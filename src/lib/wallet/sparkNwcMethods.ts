import { decodeMainnetInvoice, readHistoryInvoice, verifiedPreimage } from '@/lib/wallet/bolt11';
import type { SparkAccess } from '@/lib/wallet/sparkConnections';
import type { LightningHistoryRecord, WalletBackend, WalletHistoryQuery } from '@/lib/wallet/types';
import { withSharedComment } from './sparkSharedHistory';
import { boundedNwcMetadata, paymentMetadataMessage } from './zapMessage';

export class NwcMethodError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'NwcMethodError';
  }
}

export function sparkNwcDiscovery(access: SparkAccess, hosted = false) {
  const methods = ['get_info', 'get_balance', 'get_budget', 'make_invoice'];
  const extensions = ['13'];
  if (access.paymentMode === 'ask' || access.paymentMode === 'automatic') methods.push('pay_invoice');
  if (hosted && access.paymentMode === 'automatic') methods.push('multi_pay_invoice');
  if (hosted && access.allowHolds) methods.push('make_hold_invoice', 'settle_hold_invoice');
  if (access.allowHistory) {
    methods.push('list_transactions');
    extensions.push('05');
  }
  if (access.allowHistory || (hosted && access.allowHolds)) methods.push('lookup_invoice');
  const notifications = hosted && access.allowHistory ? ['payment_received', 'payment_sent'] : undefined;
  if (notifications) extensions.push('02');
  return { methods, extensions: extensions.sort(), ...(notifications ? { notifications } : {}) };
}

export function sparkNwcAnnouncement(access: SparkAccess, hosted = false) {
  const { methods, extensions, notifications } = sparkNwcDiscovery(access, hosted);
  return {
    content: methods.join(' '),
    tags: [['encryption', 'nip44_v2 nip04'], ['extensions', extensions.join(' ')],
      ...(notifications ? [['notifications', notifications.join(' ')]] : [])],
  };
}

const HEX32 = /^[a-f\d]{64}$/i;
export async function sparkNwcInfo(wallet: WalletBackend, access: SparkAccess, hosted = false) {
  if (!wallet.getInfo) throw new NwcMethodError('INTERNAL', 'Spark wallet information is unavailable.');
  const { pubkey, blockHeight, blockHash } = await wallet.getInfo();
  return {
    alias: wallet.label, color: '#fabc23', pubkey, network: 'mainnet', block_height: blockHeight, block_hash: blockHash,
    ...sparkNwcDiscovery(access, hosted),
  };
}

const now = () => Math.floor(Date.now() / 1000);

function wholeSats(msats: unknown): number {
  if (typeof msats !== 'number' || !Number.isSafeInteger(msats) || msats <= 0 || msats % 1000 !== 0) {
    throw new NwcMethodError('OTHER', 'Spark requires a positive amount in whole satoshis, expressed in millisatoshis.');
  }
  return msats / 1000;
}

function liveInvoice(value: unknown, errorCode: string) {
  if (typeof value !== 'string') throw new NwcMethodError(errorCode, 'A Lightning invoice is required.');
  let decoded: ReturnType<typeof decodeMainnetInvoice>;
  try {
    decoded = decodeMainnetInvoice(value);
  } catch {
    throw new NwcMethodError(errorCode, 'Invalid mainnet BOLT11 invoice.');
  }
  if (decoded.expiresAt <= now()) throw new NwcMethodError(errorCode, 'This invoice has expired.');
  return decoded;
}

async function makeInvoice(wallet: WalletBackend, params: Record<string, unknown>) {
  const sats = wholeSats(params.amount);
  const { description, description_hash: hash, expiry, metadata } = params;
  if (description !== undefined && (typeof description !== 'string' || new TextEncoder().encode(description).length > 639)) {
    throw new NwcMethodError('OTHER', 'Invoice descriptions must be text of at most 639 bytes.');
  }
  if (hash !== undefined && (typeof hash !== 'string' || !HEX32.test(hash) || description !== undefined)) {
    throw new NwcMethodError('OTHER', 'Supply either a description or a 32-byte hexadecimal description hash.');
  }
  if (expiry !== undefined && (typeof expiry !== 'number' || !Number.isSafeInteger(expiry) || expiry <= 0)) {
    throw new NwcMethodError('OTHER', 'Expiry must be a positive integer in seconds.');
  }
  if (metadata !== undefined && (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))) {
    throw new NwcMethodError('OTHER', 'Invoice metadata must be an object.');
  }

  const descriptionHash = hash?.toLowerCase();
  const invoice = liveInvoice(await wallet.makeInvoice(sats, description, { descriptionHash, expirySeconds: expiry }), 'INTERNAL');
  if (invoice.msats !== params.amount ||
      (description !== undefined && description !== invoice.description) ||
      (hash !== undefined && invoice.descriptionHash !== descriptionHash) ||
      (expiry !== undefined && invoice.expiresAt - invoice.createdAt !== expiry)) {
    throw new NwcMethodError('INTERNAL', 'The issued invoice differs from the requested terms.');
  }
  return {
    type: 'incoming',
    state: 'pending',
    invoice: invoice.invoice,
    payment_hash: invoice.paymentHash,
    amount: invoice.msats,
    fees_paid: 0,
    created_at: invoice.createdAt,
    expires_at: invoice.expiresAt,
    ...(invoice.description === undefined ? {} : { description: invoice.description }),
    ...(invoice.descriptionHash === undefined ? {} : { description_hash: invoice.descriptionHash }),
    metadata: boundedNwcMetadata(metadata),
  };
}

type AuthorizePayment = (invoice: string, sats: number, feeSats: number) => Promise<void>;

function historyQuery(params: Record<string, unknown>, signal?: AbortSignal): WalletHistoryQuery {
  function integer(key: string, fallback: number) {
    const value = params[key];
    if (value === undefined) return fallback;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new NwcMethodError('OTHER', `${key} must be a nonnegative integer.`);
    }
    return value;
  }
  for (const key of ['unpaid', 'unpaid_incoming', 'unpaid_outgoing']) {
    if (params[key] !== undefined && typeof params[key] !== 'boolean') throw new NwcMethodError('OTHER', `${key} must be a boolean.`);
  }
  const { type } = params;
  if (type !== undefined && type !== 'incoming' && type !== 'outgoing') throw new NwcMethodError('OTHER', 'Unknown transaction type.');
  return {
    from: integer('from', 0), until: integer('until', now()), type, offset: integer('offset', 0),
    limit: Math.min(integer('limit', 20), 100),
    unpaid: params.unpaid === true || params.unpaid_incoming === true,
    unpaidOutgoing: params.unpaid === true || params.unpaid_outgoing === true, signal,
  };
}

type HistoryWallet = Pick<WalletBackend, 'listLightningTransactions' | 'historyMessages'>;

/** A signer prompt or unavailable notes service should not delay a settled payment reply or a history page. */
async function optionalAnnotation<T>(operation: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T | undefined> {
  const timeout = AbortSignal.timeout(2000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  if (stop.aborted) return;
  let interrupted: (() => void) | undefined;
  const done = new Promise<undefined>(resolve => {
    interrupted = () => resolve(undefined);
    stop.addEventListener('abort', interrupted, { once: true });
  });
  try {
    return await Promise.race([operation(stop), done]);
  } catch {
    return undefined;
  } finally {
    if (interrupted) stop.removeEventListener('abort', interrupted);
  }
}

export async function withNwcHistoryMessages(wallet: HistoryWallet, records: LightningHistoryRecord[], signal?: AbortSignal) {
  const read = wallet.historyMessages;
  if (!read) return records;
  const rows = records.filter(tx => tx.state === 'settled').map(tx => ({
    id: tx.type + ':' + tx.payment_hash, direction: tx.type, paymentHash: tx.payment_hash,
  }));
  if (!rows.length) return records;
  const messages = await optionalAnnotation(stop => read.call(wallet, rows, stop), signal);
  if (!messages?.size) return records;
  return records.map(tx => {
    const comment = messages.get(tx.type + ':' + tx.payment_hash);
    return comment ? withSharedComment(tx, comment) : tx;
  });
}

export async function listNwcTransactions(wallet: HistoryWallet, params: Record<string, unknown>, signal?: AbortSignal) {
  if (!wallet.listLightningTransactions) throw new NwcMethodError('INTERNAL', 'Spark history is unavailable.');
  const query = historyQuery(params, signal);
  if (!query.limit || query.from > query.until) return { transactions: [] };
  const transactions = await withNwcHistoryMessages(wallet, await wallet.listLightningTransactions(query), signal);
  // Leave room for encryption padding and the signed event on relays with a 64 KiB limit.
  const fits = (rows: typeof transactions) => new TextEncoder().encode(JSON.stringify(rows)).length <= 40_000;
  if (fits(transactions)) return { transactions };
  const summaries = transactions.map(({ invoice: _invoice, ...summary }) => summary);
  if (fits(summaries)) return { transactions: summaries };
  throw new NwcMethodError('OTHER', 'Request a smaller page of transaction history.');
}

export async function lookupNwcInvoice(wallet: HistoryWallet, params: Record<string, unknown>,
  signal?: AbortSignal, ownsHold?: (hash: string) => boolean) {
  const hash = params.payment_hash;
  const invoice = params.invoice;
  const invoiceHash = typeof invoice === 'string' ? readHistoryInvoice(invoice)?.paymentHash : undefined;
  if ((hash !== undefined && (typeof hash !== 'string' || !HEX32.test(hash))) ||
      (invoice !== undefined && !invoiceHash) || (hash === undefined && !invoiceHash)) {
    throw new NwcMethodError('OTHER', 'Supply a valid payment hash or BOLT11 invoice.');
  }
  const paymentHash = typeof hash === 'string' ? hash.toLowerCase() : invoiceHash;
  if (invoiceHash && invoiceHash !== paymentHash) throw new NwcMethodError('OTHER', 'The invoice and payment hash do not match.');
  if (ownsHold && (!paymentHash || !ownsHold(paymentHash))) throw new NwcMethodError('NOT_FOUND', 'No hold invoice for this connection.');
  if (!wallet.listLightningTransactions) throw new NwcMethodError('INTERNAL', 'Spark history is unavailable.');
  const [record] = await wallet.listLightningTransactions({
    from: 0, until: now(), offset: 0, limit: 1, unpaid: true, unpaidOutgoing: true, paymentHash, signal,
  });
  if (!record || record.payment_hash !== paymentHash) throw new NwcMethodError('NOT_FOUND', 'Invoice not found in this wallet.');
  if (ownsHold) return { ...record };
  const [transaction] = await withNwcHistoryMessages(wallet, [record], signal);
  return { ...transaction };
}

export function nwcBalance(sats: number) {
  if (!Number.isSafeInteger(sats) || sats < 0 || !Number.isSafeInteger(sats * 1000)) {
    throw new NwcMethodError('INTERNAL', 'Invalid Spark balance.');
  }
  return { balance: sats * 1000 };
}

async function payInvoice(wallet: WalletBackend, params: Record<string, unknown>, authorizePayment: AuthorizePayment) {
  const { invoice, msats, expiresAt, paymentHash, descriptionHash } = liveInvoice(params.invoice, 'OTHER');
  const sats = wholeSats(params.amount === undefined ? msats : params.amount);
  if (msats && sats * 1000 !== msats) throw new NwcMethodError('OTHER', 'Amount differs from the invoice.');
  const amountSatsToSend = msats ? undefined : sats;
  if (!wallet.estimateFee) throw new NwcMethodError('INTERNAL', 'A fee quote is required before payment.');
  const maxFeeSats = await wallet.estimateFee(invoice, amountSatsToSend, true);
  if (!Number.isSafeInteger(maxFeeSats) || maxFeeSats < 0 || !Number.isSafeInteger(maxFeeSats * 1000)) {
    throw new NwcMethodError('INTERNAL', 'Invalid Spark fee quote.');
  }
  if (expiresAt <= now()) throw new NwcMethodError('OTHER', 'This invoice has expired.');
  const options = { maxFeeSats, amountSatsToSend };

  try {
    await authorizePayment(invoice, sats, maxFeeSats);
  } catch (error) {
    if (error instanceof NwcMethodError) throw error;
    throw new NwcMethodError('RESTRICTED', 'Payment was not approved.');
  }
  if (expiresAt <= now()) throw new NwcMethodError('OTHER', 'This invoice has expired.');
  const payment = await wallet.payInvoice(invoice, options);

  const preimage = verifiedPreimage(payment.preimage, paymentHash);
  // A note is an annotation on the submitted payment. A history storage error must never invite a second debit.
  const save = wallet.saveSharedOutgoingMessage;
  // A direct Spark transfer is paid without a preimage: its transfer still carries the note.
  if (save && (preimage || payment.pending || payment.transferId)) {
    await optionalAnnotation(async () => {
      const message = paymentMetadataMessage(params.metadata, sats * 1000, descriptionHash);
      if (message) await save.call(wallet, { paymentHash, transferId: payment.transferId, message });
    });
  }
  if (payment.pending || !preimage) {
    throw new NwcMethodError('INTERNAL', 'Payment has no verified settlement proof. Check wallet activity before retrying.');
  }
  const feesPaid = payment.feeMsats ?? (payment.feeSats === undefined ? undefined : payment.feeSats * 1000);
  return {
    preimage,
    ...(feesPaid !== undefined && Number.isSafeInteger(feesPaid) && feesPaid >= 0 ? { fees_paid: feesPaid } : {}),
  };
}

/** Execute a decrypted NIP-47 request and return its result, or throw an error for the response envelope. */
export async function runSparkNwcMethod(
  wallet: WalletBackend, method: string, params: Record<string, unknown>, access: SparkAccess, authorizePayment: AuthorizePayment,
  signal?: AbortSignal, hosted = false, holdStore?: { requestId(hash: string): string | undefined },
): Promise<Record<string, unknown>> {
  if (wallet.kind !== 'spark') throw new NwcMethodError('RESTRICTED', 'This connection requires a Spark wallet.');
  try {
    switch (method) {
      case 'get_info':
        return await sparkNwcInfo(wallet, access, hosted);
      case 'get_budget':
        // NWC-13 requires an empty object for a connection without a configured spending limit.
        return {};
      case 'get_balance':
        return nwcBalance(await wallet.getBalance());
      case 'make_invoice':
        return await makeInvoice(wallet, params);
      case 'list_transactions':
        if (!access.allowHistory) throw new NwcMethodError('RESTRICTED', 'Transaction history is disabled for this connection.');
        return await listNwcTransactions(wallet, params, signal);
      case 'lookup_invoice':
        if (access.allowHistory) return await lookupNwcInvoice(wallet, params, signal);
        if (hosted && access.allowHolds && holdStore) return await lookupNwcInvoice(wallet, params, signal, hash => !!holdStore.requestId(hash));
        throw new NwcMethodError('RESTRICTED', 'Transaction history is disabled for this connection.');
      case 'pay_invoice':
        if (access.paymentMode !== 'ask' && access.paymentMode !== 'automatic') {
          throw new NwcMethodError('RESTRICTED', 'Payments are disabled for this connection.');
        }
        return await payInvoice(wallet, params, authorizePayment);
      case 'pay_keysend':
      case 'multi_pay_keysend':
        throw new NwcMethodError('NOT_IMPLEMENTED', 'Spark requires a BOLT11 invoice for Lightning payments to another wallet.');
      case 'cancel_hold_invoice':
        throw new NwcMethodError('NOT_IMPLEMENTED', 'This Spark provider does not offer early cancellation of a Lightning hold invoice.');
      default:
        throw new NwcMethodError('NOT_IMPLEMENTED', 'Unknown wallet method.');
    }
  } catch (error) {
    if (error instanceof NwcMethodError) throw error;
    if (method === 'pay_invoice' && error instanceof Error) {
      if (/not enough sats|insufficient balance/i.test(error.message)) throw new NwcMethodError('INSUFFICIENT_BALANCE', 'Not enough sats in the wallet.');
      if (/may still be going through/i.test(error.message)) throw new NwcMethodError('INTERNAL', 'Payment outcome unknown. Check wallet activity before retrying.');
      throw new NwcMethodError('PAYMENT_FAILED', 'Spark could not complete the payment.');
    }
    throw new NwcMethodError('INTERNAL', 'Spark could not complete the request.');
  }
}
