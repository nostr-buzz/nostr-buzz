import { t } from '@/lib/i18n';
import { invoicePaymentHash, readHistoryInvoice } from './bolt11';
import { beginPayment, finishPayment } from './paymentActivity';
import type { WalletBackend, WalletPaymentOptions, WalletPaymentResult, WalletTx } from './types';

/** A string is a device-only note. The object carries the actual recipient-shared LNURL comment or zap. */
export type PaymentNote = string | NonNullable<WalletPaymentOptions['metadata']>;

type Note = { text: string } | { hash: string };
type NoteStatus = 'saved' | 'preserved' | 'unavailable';
type BoundNotes = { scope: string; notes: Map<string, Note> };
type SealedNote = { scope: string; id: string; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };

const bindings = new WeakMap<WalletBackend, BoundNotes>();
const listeners = new Set<() => void>();
let version = 0;
let database: Promise<IDBDatabase> | undefined;

export const paymentNotesVersion = () => version;
export function subscribePaymentNotes(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function changed() {
  version++;
  for (const listener of listeners) listener();
}

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('nostr-buzz-payment-notes', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('keys');
      request.result.createObjectStore('notes', { keyPath: ['scope', 'id'] });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Note storage is busy.'));
  }).catch(error => { database = undefined; throw error; });
  return database;
}

function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Note storage is unavailable.'));
  });
}

/** Concurrent first writes in two tabs must use the same non-exportable key. */
async function encryptionKey(db: IDBDatabase, scope: string) {
  const existing = await read<CryptoKey | undefined>(db.transaction('keys').objectStore('keys').get(scope));
  if (existing) return existing;
  let key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const tx = db.transaction('keys', 'readwrite');
  const store = tx.objectStore('keys');
  const request = store.get(scope);
  request.onsuccess = () => {
    if (request.result) key = request.result as CryptoKey;
    else store.add(key, scope);
  };
  await committed(tx);
  return key;
}

const aad = (scope: string, id: string) => new TextEncoder().encode(JSON.stringify([scope, id]));

async function decryptNote(row: SealedNote, key: CryptoKey): Promise<Note> {
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: row.iv, additionalData: aad(row.scope, row.id) }, key, row.ciphertext);
  const note = JSON.parse(new TextDecoder().decode(bytes));
  if (typeof note?.text === 'string') return { text: note.text };
  if (typeof note?.hash === 'string' && exactHash(note.hash)) return { hash: note.hash };
  throw new Error('Invalid payment note.');
}

async function loadNotes(bound: BoundNotes) {
  const db = await openDatabase();
  const tx = db.transaction(['keys', 'notes']);
  const range = IDBKeyRange.bound([bound.scope, ''], [bound.scope, '\uffff']);
  const [key, rows] = await Promise.all([
    read<CryptoKey | undefined>(tx.objectStore('keys').get(bound.scope)),
    read<SealedNote[]>(tx.objectStore('notes').getAll(range)),
  ]);
  if (!key) return;
  for (const row of rows) {
    try {
      bound.notes.set(row.id, await decryptNote(row, key));
    } catch { /* A damaged record must not hide the rest of the wallet's history. */ }
  }
  if (rows.length) changed();
}

export function bindPaymentNotes(backend: WalletBackend, ownerPubkey: string, walletScope: string): void {
  if (!ownerPubkey || !walletScope) {
    if (bindings.delete(backend)) changed();
    return;
  }
  const scope = JSON.stringify([ownerPubkey, backend.kind, walletScope]);
  const previous = bindings.get(backend);
  if (previous?.scope === scope) return;
  const bound: BoundNotes = { scope, notes: new Map() };
  bindings.set(backend, bound);
  if (previous) changed();
  void loadNotes(bound).catch(() => undefined);
}

export function walletActivityScope(backend: WalletBackend) {
  return bindings.get(backend)?.scope;
}

const exactHash = (value?: string) => value && /^[a-f\d]{64}$/i.test(value) ? value.toLowerCase() : undefined;

export function outgoingNote(backend: WalletBackend, tx: WalletTx): string | undefined {
  if (tx.direction !== 'outgoing') return;
  const notes = bindings.get(backend)?.notes;
  const hash = exactHash(tx.paymentHash);
  const byHash = hash && notes?.get('hash:' + hash);
  if (byHash && 'text' in byHash) return byHash.text;
  const transfer = backend.kind === 'spark' && notes?.get('transfer:' + tx.id);
  if (!transfer) return;
  if ('text' in transfer) return transfer.text;
  if (hash && hash !== transfer.hash) return;
  const original = notes?.get('hash:' + transfer.hash);
  if (original && 'text' in original) return original.text;
}

async function seal(scope: string, id: string, note: Note, key: CryptoKey): Promise<SealedNote> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(scope, id) },
    key, new TextEncoder().encode(JSON.stringify(note)));
  return { scope, id, iv, ciphertext };
}

/** Insert only missing associations in one serialized transaction across all tabs.
 * A later Spark transfer ID can point to an earlier pending note without rewriting it. */
async function saveNote(bound: BoundNotes | undefined, hash: string | undefined, transferId: string | undefined, text: string): Promise<NoteStatus> {
  if (!bound || (!hash && !transferId)) return 'unavailable';
  try {
    const db = await openDatabase();
    const key = await encryptionKey(db, bound.scope);
    const entries: [string, Note][] = [];
    if (hash) entries.push(['hash:' + hash, { text }]);
    if (transferId) entries.push(['transfer:' + transferId, hash ? { hash } : { text }]);
    const sealed = await Promise.all(entries.map(([id, note]) => seal(bound.scope, id, note, key)));
    const tx = db.transaction('notes', 'readwrite');
    const store = tx.objectStore('notes');
    const existing = new Map<string, SealedNote>();
    for (const row of sealed) {
      const request = store.get([row.scope, row.id]);
      request.onsuccess = () => {
        if (request.result) existing.set(row.id, request.result);
        else store.add(row);
      };
    }
    await committed(tx);
    let status: NoteStatus = 'saved';
    for (const [id, proposed] of entries) {
      const prior = existing.get(id);
      const actual = prior ? await decryptNote(prior, key) : proposed;
      bound.notes.set(id, actual);
      if (('text' in actual && actual.text !== text) || ('hash' in actual && actual.hash !== hash)) status = 'preserved';
    }
    changed();
    return status;
  } catch {
    return 'unavailable';
  }
}

export function noteFeedback(status?: NoteStatus) {
  if (status === 'saved') return t('Note saved in wallet history on this device.');
  if (status === 'preserved') return t('Your earlier history note was kept.');
  if (status === 'unavailable') return t('Your note could not be saved on this device.');
}

export function alreadyPaid(error: unknown) {
  return error instanceof Error && /already[ _-]paid/i.test(error.message);
}

function unknownOutcome(error: Error) {
  return /still be going through|outcome (?:is )?unknown|unknown (?:payment )?outcome|SendOutcomeUnknown/i.test(error.name + ' ' + error.message);
}

export function uncertainPayment(error: unknown) {
  if (!(error instanceof Error) || alreadyPaid(error) || /duplicate/i.test(error.message)) return false;
  return unknownOutcome(error) || /timeout|timed out|did not answer|network error|failed to fetch|connection (?:lost|closed)|wallet sent an empty answer|wallet answered a different request/i.test(error.name + ' ' + error.message);
}

/** Reserve the invoice before dispatch. Keep its note on successful and uncertain outcomes. */
export async function payInvoiceWithNote(backend: WalletBackend, invoice: string, note: PaymentNote, omitWalletMetadata = false,
  submission?: { automatic?: boolean; beforePay: () => void }) {
  const bound = bindings.get(backend);
  const text = typeof note === 'string' ? note : note.comment;
  const shared = typeof note === 'string' ? undefined : note;
  const terms = readHistoryInvoice(invoice);
  const invoiceHash = terms?.paymentHash ?? invoicePaymentHash(invoice);
  if (submission?.automatic && (!terms || !bound)) throw new Error(t('Could not save the payment attempt on this device.'));
  const reservation = bound && terms ? await beginPayment(bound.scope, {
    paymentHash: terms.paymentHash, sats: terms.msats / 1000, createdAt: terms.createdAt, sparkInvoice: terms.sparkInvoice,
  }, !!submission?.automatic) : undefined;
  if (reservation?.previous) {
    submission?.beforePay();
    if (reservation.previous === 'completed') throw new Error('Invoice already paid');
    return { pending: true, paymentHash: invoiceHash, noteStatus: undefined, sharingFeedback: undefined };
  }
  const attempt = reservation?.attempt;
  const metadata = backend.kind === 'nwc' && invoiceHash && !omitWalletMetadata ? shared : undefined;
  const writer = backend.saveSharedOutgoingMessage;
  let submitted = true;
  let result: WalletPaymentResult;
  try {
    submission?.beforePay();
  } catch (error) {
    if (attempt) await finishPayment(attempt, 'failed');
    throw error;
  }
  try {
    result = metadata ? await backend.payInvoice(invoice, { metadata }) : await backend.payInvoice(invoice);
  } catch (error) {
    if (!uncertainPayment(error)) {
      if (attempt && !alreadyPaid(error) && !(error instanceof Error && /duplicate/i.test(error.message))) {
        await finishPayment(attempt, 'failed');
      }
      throw error;
    }
    result = { pending: true };
    // Spark explicitly identifies an unknown outcome after its SDK submission.
    submitted = error instanceof Error && unknownOutcome(error);
  }
  const returnedHash = exactHash(result.paymentHash);
  const conflict = result.paymentHash !== undefined && (!returnedHash || (invoiceHash && returnedHash !== invoiceHash));
  if (conflict) result = { ...result, pending: true };
  if (attempt && !result.pending) await finishPayment(attempt, 'completed').catch(() => undefined);
  let noteStatus: NoteStatus | undefined;
  if (text) {
    noteStatus = conflict ? 'unavailable'
      : await saveNote(bound, invoiceHash ?? returnedHash, backend.kind === 'spark' ? result.transferId : undefined, text);
  }
  let sharingFeedback: string | undefined;
  if (shared && backend.kind === 'nwc') {
    sharingFeedback = metadata && result.metadataSent !== false
      ? t('Your wallet provider decides whether to keep the shared message in its history.')
      : t('The shared message was omitted from the wallet payment request.');
  } else if (shared && text) {
    sharingFeedback = t('Could not confirm that the shared message is available to connected wallet apps.');
    if (noteStatus === 'preserved') {
      sharingFeedback = t('Sharing was skipped because this payment already has a different history note.');
    } else if (writer && submitted && invoiceHash && !conflict && bindings.get(backend) === bound) {
      try {
        await writer.call(backend, { paymentHash: invoiceHash, transferId: result.transferId, message: text });
        sharingFeedback = t('Shared message saved for connected wallet apps.');
      } catch { /* The payment has already been submitted. Only message sharing failed. */ }
    }
  }
  return { ...result, noteStatus, sharingFeedback };
}
