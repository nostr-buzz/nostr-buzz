import { t, tf } from '@/lib/i18n';
import { type NostrEvent, NSecSigner } from '@nostrify/nostrify';
import type { useNostr } from '@nostrify/react';
import { verifyEvent } from 'nostr-tools';
import { boundedNwcMetadata, zapMessage } from './zapMessage';

import { normalizeRelayUrl } from '@/lib/sanitize';
import { invoicePaymentHash, readHistoryInvoice, verifiedPreimage } from '@/lib/wallet/bolt11';
import type { WalletBackend, WalletInvoiceReference, WalletPaymentOptions, WalletPaymentResult, WalletTx } from '@/lib/wallet/types';

type Pool = ReturnType<typeof useNostr>['nostr'];

const HEX64 = /^[0-9a-f]{64}$/;
const REQUEST = 23194;
const RESPONSE = 23195;
const INFO = 13194;

export interface NwcConnection {
  walletPubkey: string;
  relays: string[];
  secret: string;
  lud16?: string;
}

/** Parse "nostr+walletconnect://<wallet pubkey>?relay=wss://…&secret=<hex>&lud16=…" (NIP-47). */
export function parseNwcUri(value: string): NwcConnection {
  const text = value.trim();
  if (!/^nostr\+walletconnect:/i.test(text)) throw new Error(t('Paste a connection string that starts with nostr+walletconnect://'));
  const url = new URL(text.replace(/^nostr\+walletconnect:(\/\/)?/i, 'https://'));
  const walletPubkey = url.hostname.toLowerCase();
  const secret = (url.searchParams.get('secret') ?? '').toLowerCase();
  const relays = url.searchParams
    .getAll('relay')
    .map((relay) => normalizeRelayUrl(relay))
    .filter((relay): relay is string => !!relay);
  if (!HEX64.test(walletPubkey) || !HEX64.test(secret) || relays.length === 0) throw new Error(t("This connection string isn't complete."));
  const lud16 = url.searchParams.get('lud16') ?? undefined;
  return { walletPubkey, relays, secret, lud16 };
}

function fromHex(hex: string): Uint8Array {
  return new Uint8Array(hex.match(/../g)?.map((byte) => parseInt(byte, 16)) ?? []);
}

interface NwcError {
  code: string;
  message: string;
}

export class NwcMetadataRejectedError extends Error {
  constructor() {
    super(t('Your wallet declined the optional payment metadata. You can pay this invoice without sending the metadata to your wallet.'));
  }
}

export class NwcPaymentRejectedError extends Error {}

function paymentError({ code, message }: NwcError, hasMetadata: boolean): Error | undefined {
  if (code === 'ALREADY_PAID' || /already[ _-](?:paid|settled)/i.test(message)) return new Error('This invoice was already paid.');
  if (/OUTCOME_UNKNOWN|DUPLICATE_PAYMENT/.test(code) || /outcome (?:is )?unknown|unknown (?:payment )?outcome|payment (?:is )?(?:already )?in progress/i.test(message)) {
    return new Error('Payment outcome unknown. Check your wallet history.');
  }
  const unsupportedMetadata = /metadata/i.test(message) && /unsupported|not supported|not accept|not implemented|unexpected|unknown (?:field|parameter|metadata)/i.test(message);
  if (hasMetadata && (code === 'UNSUPPORTED_METADATA' || unsupportedMetadata)) {
    if (['UNSUPPORTED_METADATA', 'BAD_REQUEST', 'NOT_IMPLEMENTED', 'INVALID_PARAMS'].includes(code)) return new NwcMetadataRejectedError();
    // An error while saving optional metadata can occur after a debit.
    return new Error('Payment outcome unknown. Check your wallet history.');
  }
  if (['INSUFFICIENT_BALANCE', 'QUOTA_EXCEEDED', 'RATE_LIMITED', 'RESTRICTED', 'UNAUTHORIZED', 'PAYMENT_FAILED', 'NOT_IMPLEMENTED'].includes(code)) {
    return new NwcPaymentRejectedError(ERROR_TEXT[code] ?? message);
  }
}

const ERROR_TEXT: Record<string, string> = {
  INSUFFICIENT_BALANCE: t('Not enough sats in the wallet.'),
  QUOTA_EXCEEDED: t('This connection reached its spending limit.'),
  RATE_LIMITED: t('Too many requests. Try again in a moment.'),
  RESTRICTED: t("This connection isn't allowed to do that."),
  UNAUTHORIZED: t('The wallet no longer accepts this connection.'),
  PAYMENT_FAILED: t('The payment failed.'),
  NOT_IMPLEMENTED: t("The wallet doesn't support this."),
};

interface NwcTransaction {
  type: WalletTx['direction'];
  description?: string;
  description_hash?: string;
  payment_hash?: string;
  invoice?: string;
  amount: number;
  fees_paid?: number;
  created_at: number;
  settled_at?: number | null;
  state?: string;
  metadata?: unknown;
}

function hash32(value: unknown): string | undefined {
  if (typeof value === 'string' && /^[a-f\d]{64}$/i.test(value)) return value.toLowerCase();
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function trimmedText(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function parseStructured(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  if (!/^[{["]/.test(value.trimStart())) return;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function invoiceDescription(value: unknown): string | undefined {
  const text = trimmedText(value);
  if (!text) return;
  const data = parseStructured(text);
  if (Array.isArray(data)) return trimmedText(data.find(entry => Array.isArray(entry) && entry[0] === 'text/plain')?.[1]);
  if (record(data) || (typeof data === 'string' && typeof parseStructured(data) === 'object')) return;
  const literal = typeof data === 'string' ? data.trim() : text;
  if (!/^(?:[a-f\d]{64,}|(?:lightning:)?ln(?:bc|tb|bcrt)\w+|(?:spark|sp)1\w+)$/i.test(literal)) return text;
}

function transactionStatus(tx: NwcTransaction): WalletTx['status'] {
  if (tx.state === 'expired' || tx.state === 'failed') return 'failed';
  if (tx.state === 'settled' || (typeof tx.settled_at === 'number' && tx.settled_at > 0)) return 'completed';
  return 'pending';
}

function historyTransaction(tx: NwcTransaction, index: number): WalletTx {
  const invoice = typeof tx.invoice === 'string' ? readHistoryInvoice(tx.invoice) : undefined;
  const invoiceHash = invoice?.paymentHash ?? (typeof tx.invoice === 'string' ? invoicePaymentHash(tx.invoice) : undefined);
  const reported = hash32(tx.payment_hash);
  const commitment = hash32(tx.description_hash);
  const paymentHash = reported ?? invoiceHash;
  // Only join receipt hashes from the same record. Some older wallets return only the fields.
  const conflict = (reported && invoiceHash && reported !== invoiceHash) || (invoice &&
    ((commitment && commitment !== invoice.descriptionHash) || (invoice.description !== undefined && invoice.descriptionHash !== undefined)));
  const descriptionHash = conflict ? undefined : invoice?.descriptionHash ?? commitment;
  const metadata = boundedNwcMetadata(tx.metadata);
  const payer = record(metadata.payer_data) ? metadata.payer_data : {};
  const recipient = record(metadata.recipient_data) ? metadata.recipient_data : {};
  const zap = !conflict ? zapMessage(tx.description, tx.amount, descriptionHash) ?? zapMessage(metadata.nostr, tx.amount, descriptionHash)
    ?? zapMessage(invoice?.description, tx.amount, descriptionHash) : undefined;
  const name = tx.type === 'incoming' ? trimmedText(payer.name) : trimmedText(recipient.identifier);
  return {
    id: `${tx.type}:${paymentHash ?? `${tx.created_at}-${index}`}`,
    paymentHash, descriptionHash, direction: tx.type,
    amountSats: Math.floor(tx.amount / 1000),
    feeSats: typeof tx.fees_paid === 'number' ? tx.fees_paid / 1000 : undefined,
    message: zap ?? trimmedText(metadata.comment) ?? trimmedText(metadata.message) ?? trimmedText(payer.message),
    description: invoiceDescription(tx.description) ?? (!conflict ? invoiceDescription(invoice?.description) : undefined)
      ?? (name ? (tx.type === 'incoming' ? tf('From {name}', { name }) : tf('To {name}', { name })) : undefined),
    createdAt: tx.created_at,
    status: transactionStatus(tx),
  };
}

/** A wallet reached over Nostr Wallet Connect (NIP-47): Alby Hub, Primal, Coinos and others. */
export class NwcWallet implements WalletBackend {
  readonly kind = 'nwc' as const;
  readonly label: string;
  readonly lightningAddress?: string;
  private readonly signer: NSecSigner;
  private readonly lifetime = new AbortController();
  private encryption: Promise<'nip44_v2' | 'nip04'> | undefined;

  constructor(
    private readonly pool: Pool,
    private readonly connection: NwcConnection,
  ) {
    this.signer = new NSecSigner(fromHex(connection.secret));
    this.lightningAddress = connection.lud16;
    this.label = connection.lud16 ? connection.lud16.split('@')[1] ?? t('Connected wallet') : t('Connected wallet');
  }

  /** NIP-44 when the wallet says it supports it (its info event), the older NIP-04 otherwise. */
  private scheme(): Promise<'nip44_v2' | 'nip04'> {
    this.encryption ??= (async () => {
      try {
        const events = await this.pool.query([{ kinds: [INFO], authors: [this.connection.walletPubkey], limit: 1 }], {
          relays: this.connection.relays,
          signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(5000)]),
        });
        const info = events.find(e => e.kind === INFO && e.pubkey === this.connection.walletPubkey && verifyEvent(e));
        const supported = info?.tags.find(([name]) => name === 'encryption')?.[1]?.split(/\s+/) ?? [];
        return supported.includes('nip44_v2') ? 'nip44_v2' : 'nip04';
      } catch {
        return 'nip04';
      }
    })();
    return this.encryption;
  }

  private async request<T>(method: string, params: Record<string, unknown>, timeoutMs = 30_000): Promise<T> {
    this.lifetime.signal.throwIfAborted();
    const scheme = await this.scheme();
    this.lifetime.signal.throwIfAborted();
    const wallet = this.connection.walletPubkey;
    const payload = JSON.stringify({ method, params });
    const content =
      scheme === 'nip44_v2' ? await this.signer.nip44.encrypt(wallet, payload) : await this.signer.nip04.encrypt(wallet, payload);
    const event = await this.signer.signEvent({
      kind: REQUEST,
      content,
      tags: [['p', wallet], ...(scheme === 'nip44_v2' ? [['encryption', 'nip44_v2']] : [])],
      created_at: Math.floor(Date.now() / 1000),
    });

    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let submitted = false;
    let explicitRejection = false;
    try {
      // Listen first, then send, so a fast answer isn't missed.
      const answer = (async (): Promise<NostrEvent> => {
        for await (const message of this.pool.req([{ kinds: [RESPONSE], authors: [wallet], '#e': [event.id] }], {
          relays: this.connection.relays,
          signal,
        })) {
          if (message[0] !== 'EVENT') continue;
          const reply = message[2];
          if (reply.kind !== RESPONSE || reply.pubkey !== wallet || !verifyEvent(reply)) continue;
          const refs = reply.tags.filter(([name]) => name === 'e');
          const recipients = reply.tags.filter(([name]) => name === 'p');
          if (refs.length === 1 && refs[0][1] === event.id &&
              (recipients.length === 0 || (recipients.length === 1 && recipients[0][1] === event.pubkey))) return reply;
        }
        throw new Error('The wallet did not answer.');
      })();
      const publish = async () => {
        await new Promise(resolve => setTimeout(resolve, 150));
        signal.throwIfAborted();
        submitted = true;
        await this.pool.event(event, { relays: this.connection.relays, signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
      };
      const [response] = await Promise.all([answer, publish()]);
      const plain =
        scheme === 'nip44_v2' || !response.content.includes('?iv=')
          ? await this.signer.nip44.decrypt(wallet, response.content).catch(() => this.signer.nip04.decrypt(wallet, response.content))
          : await this.signer.nip04.decrypt(wallet, response.content);
      const body = JSON.parse(plain) as { result_type?: string; result?: T; error?: NwcError | null };
      if (body.result_type !== undefined && body.result_type !== method) throw new Error('The wallet answered a different request.');
      if (body.error) {
        const { code, message } = body.error;
        if (method === 'pay_invoice') {
          if (body.result != null) throw new Error('Payment outcome unknown. Check your wallet history.');
          const specific = paymentError(body.error, !!params.metadata);
          if (specific) {
            explicitRejection = true;
            throw specific;
          }
        }
        throw new Error(ERROR_TEXT[code] ?? message ?? 'The wallet returned an error.');
      }
      if (body.result == null) throw new Error('The wallet sent an empty answer.');
      return body.result;
    } catch (error) {
      if (method === 'pay_invoice' && submitted && !explicitRejection) {
        throw new Error('Payment outcome unknown. Check your wallet history.', { cause: error });
      }
      if (controller.signal.aborted) throw new Error('The wallet did not answer in time. Is it online?', { cause: error });
      throw error;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async getBalance(): Promise<number> {
    const result = await this.request<{ balance: number }>('get_balance', {});
    if (!Number.isSafeInteger(result.balance) || result.balance < 0) throw new Error(t('Could not read the wallet balance.'));
    return Math.floor(result.balance / 1000);
  }

  async payInvoice(invoice: string, options?: WalletPaymentOptions): Promise<WalletPaymentResult> {
    const params: { invoice: string; metadata?: WalletPaymentOptions['metadata'] } = { invoice };
    const shared = options?.metadata;
    if (shared) {
      // Bound the encoded object, including JSON escaping and multibyte text.
      const fits = (metadata: NonNullable<typeof shared>) => new TextEncoder().encode(JSON.stringify(metadata)).length <= 4096;
      const comment = { comment: shared.comment };
      const zap = shared.nostr && { ...comment, nostr: shared.nostr };
      if (zap && fits(zap)) params.metadata = zap;
      else if (comment.comment && fits(comment)) params.metadata = comment;
    }
    const result = await this.request<{ preimage: string; fees_paid?: number }>('pay_invoice', params, 90_000);
    const paymentHash = invoicePaymentHash(invoice);
    const preimage = paymentHash && verifiedPreimage(result.preimage, paymentHash);
    return {
      paymentHash, preimage, pending: !preimage,
      feeSats: result.fees_paid !== undefined ? Math.ceil(result.fees_paid / 1000) : undefined,
      ...(shared && { metadataSent: !!params.metadata }),
    };
  }

  async makeInvoice(sats: number, description?: string): Promise<string> {
    const result = await this.request<{ invoice: string }>('make_invoice', { amount: sats * 1000, ...(description ? { description } : {}) });
    const terms = typeof result.invoice === 'string' && readHistoryInvoice(result.invoice);
    if (!terms || terms.msats !== sats * 1000) throw new Error(t('The wallet returned an invalid invoice or a different amount.'));
    return result.invoice;
  }

  async listTransactions(limit = 30): Promise<WalletTx[]> {
    const result = await this.request<{ transactions: NwcTransaction[] }>('list_transactions', { limit });
    return result.transactions.flatMap((tx, index) =>
      tx && (tx.type === 'incoming' || tx.type === 'outgoing') ? [historyTransaction(tx, index)] : []);
  }

  async lookupPaymentState(reference: WalletInvoiceReference | string, direction: WalletTx['direction']): Promise<WalletTx['status'] | undefined> {
    const decoded = typeof reference === 'string' ? readHistoryInvoice(reference) : undefined;
    const terms = typeof reference !== 'string' ? reference : decoded && { ...decoded, sats: decoded.msats / 1000 };
    if (!terms) return;
    const matches = (tx: NwcTransaction) => tx?.type === direction && tx.amount === terms.sats * 1000
      && (tx.payment_hash ? hash32(tx.payment_hash) === terms.paymentHash : !!tx.invoice)
      && (!tx.invoice || invoicePaymentHash(tx.invoice) === terms.paymentHash);
    let tx: NwcTransaction | undefined;
    try {
      const row = await this.request<NwcTransaction>('lookup_invoice', { payment_hash: terms.paymentHash });
      if (matches(row)) tx = row;
    } catch { /* Some grants only include list_transactions. */ }
    if (!tx) {
      const result = await this.request<{ transactions: NwcTransaction[] }>('list_transactions', {
        from: terms.createdAt, limit: 100, unpaid: true, type: direction,
      });
      tx = result.transactions.find(matches);
    }
    if (!tx) return;
    return transactionStatus(tx);
  }

  async close(): Promise<void> {
    // Stop this wallet’s requests without closing relays shared with the rest of the app.
    this.lifetime.abort();
  }
}
