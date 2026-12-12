import { t } from '@/lib/i18n';
import type { WalletInvoiceReference, WalletTx } from './types';

export interface PaymentAttempt extends WalletInvoiceReference {
  scope: string;
  attemptId: string;
  started: number;
  status: WalletTx['status'];
  // Only automatic payments are indexed by wallet and local calendar day.
  day?: string;
  resolvedAt?: number;
}

export class DailyLimitError extends Error {
  constructor() { super(t('This payment exceeds your daily automatic payment limit. Review it to pay manually.')); }
}

let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('nostr-buzz-payment-activity', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('attempts', { keyPath: ['scope', 'paymentHash'] });
      store.createIndex('day', ['scope', 'day']);
      store.createIndex('status', ['scope', 'status']);
      store.createIndex('resolved', ['scope', 'resolvedAt']);
      request.result.createObjectStore('limits');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { database = undefined; throw error; });
  return database;
}

function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error(t('Could not save the payment attempt on this device.')));
  });
}

export async function dailyLimit(scope: string): Promise<number | undefined> {
  const db = await openDatabase();
  return read(db.transaction('limits').objectStore('limits').get(scope));
}

export async function setDailyLimit(scope: string, sats: number | undefined) {
  if (sats !== undefined && (!Number.isSafeInteger(sats) || sats <= 0)) throw new Error(t('Enter a valid amount in whole sats.'));
  const db = await openDatabase();
  const tx = db.transaction('limits', 'readwrite');
  if (sats === undefined) tx.objectStore('limits').delete(scope);
  else tx.objectStore('limits').put(sats, scope);
  await committed(tx);
}

export async function paymentAttempt(scope: string, hash: string): Promise<PaymentAttempt | undefined> {
  const db = await openDatabase();
  return read(db.transaction('attempts').objectStore('attempts').get([scope, hash]));
}

export async function trackedPayments(scope: string) {
  const db = await openDatabase();
  const store = db.transaction('attempts').objectStore('attempts');
  const since = Date.now() - 7 * 24 * 3600_000;
  const range = IDBKeyRange.bound([scope, since], [scope, Number.MAX_SAFE_INTEGER]);
  const [pending, checked] = await Promise.all([
    read<PaymentAttempt[]>(store.index('status').getAll([scope, 'pending'])),
    read<PaymentAttempt[]>(store.index('resolved').getAll(range)),
  ]);
  return { pending: pending.sort((a, b) => b.started - a.started), checked: checked.reverse().slice(0, 20) };
}

/** The allowance check and the reservation must serialize across browser tabs. */
export async function beginPayment(scope: string, terms: WalletInvoiceReference, automatic: boolean) {
  const db = await openDatabase();
  const tx = db.transaction(['attempts', 'limits'], 'readwrite');
  const store = tx.objectStore('attempts');
  const now = new Date();
  const day = now.toLocaleDateString('en-CA');
  const [existing, limit] = await Promise.all([
    read<PaymentAttempt | undefined>(store.get([scope, terms.paymentHash])),
    automatic ? read<number | undefined>(tx.objectStore('limits').get(scope)) : undefined,
  ]);
  if (existing?.status === 'pending') return { previous: 'pending' } as const;
  if (existing?.status === 'completed') return { previous: 'completed' } as const;
  if (limit !== undefined) {
    const today = await read<PaymentAttempt[]>(store.index('day').getAll([scope, day]));
    const spent = today.reduce((sum, row) => sum + (row.status === 'failed' ? 0 : row.sats), 0);
    if (spent + terms.sats > limit) throw new DailyLimitError();
  }
  const attempt: PaymentAttempt = { ...terms, scope, attemptId: crypto.randomUUID(), started: now.getTime(),
    status: 'pending', ...(automatic && { day }) };
  store.put(attempt);
  await committed(tx);
  return { attempt } as const;
}

export async function finishPayment(attempt: PaymentAttempt, status: 'completed' | 'failed', reconciled = false) {
  const db = await openDatabase();
  const tx = db.transaction('attempts', 'readwrite');
  const store = tx.objectStore('attempts');
  const current = await read<PaymentAttempt | undefined>(store.get([attempt.scope, attempt.paymentHash]));
  if (current?.attemptId === attempt.attemptId && current.status === 'pending') store.put({ ...current, status, ...(reconciled && { resolvedAt: Date.now() }) });
  await committed(tx);
}
