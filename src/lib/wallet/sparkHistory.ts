import { decodeSparkAddress, type SparkWallet } from '@buildonspark/spark-sdk';
import { InvoiceStatus } from '@buildonspark/spark-sdk/proto/spark';
import {
  BitcoinNetwork, SparkUserRequestType, type CurrencyAmount, type LightningReceiveRequest, type LightningSendRequest, type UserRequest, type WalletTransfer,
} from '@buildonspark/spark-sdk/types';
import { hex } from '@scure/base';

import { readHistoryInvoice, verifiedPreimage } from '@/lib/wallet/bolt11';
import { sparkHoldAccepted } from './sparkHoldInvoices';
import {
  applyHistoryComments, enrichSharedHistory, historyRowRefs, lookupSharedHistory,
  rememberHistoryRefs, sharedHistoryRefs, type SharedHistoryLookup, type SharedHistoryMatch, type SharedHistoryRef,
} from './sparkSharedHistory';
import type { LightningHistoryRecord, WalletHistoryQuery } from '@/lib/wallet/types';

type HistoryWallet = Pick<SparkWallet, 'getUserRequests' | 'getTransfers' | 'querySparkInvoices' | 'getTransfer' | 'getIdentityPublicKey' | 'queryHTLC'>;
type LightningRequest = LightningReceiveRequest | LightningSendRequest;
type State = LightningHistoryRecord['state'];

const MSATS_PER_UNIT: Partial<Record<CurrencyAmount['originalUnit'], number>> = {
  BITCOIN: 1e11, MILLIBITCOIN: 1e8, MICROBITCOIN: 1e5, NANOBITCOIN: 100, SATOSHI: 1000, MILLISATOSHI: 1,
};

export function sparkAmountMsats(amount?: CurrencyAmount): number | undefined {
  if (!amount) return;
  const scale = MSATS_PER_UNIT[amount.originalUnit];
  if (!scale) return;
  const msats = amount.originalValue * scale;
  return Number.isSafeInteger(msats) && msats >= 0 ? msats : undefined;
}

export function sparkSendState(status: LightningSendRequest['status']): 'settled' | 'failed' | 'pending' {
  switch (status) {
    case 'LIGHTNING_PAYMENT_SUCCEEDED':
    case 'PREIMAGE_PROVIDED':
    case 'TRANSFER_COMPLETED':
      return 'settled';
    case 'LIGHTNING_PAYMENT_FAILED':
    case 'TRANSFER_FAILED':
    case 'USER_TRANSFER_VALIDATION_FAILED':
    case 'PREIMAGE_PROVIDING_FAILED':
    case 'PENDING_USER_SWAP_RETURN':
    case 'USER_SWAP_RETURNED':
    case 'USER_SWAP_RETURN_FAILED':
      return 'failed';
    default:
      return 'pending';
  }
}

function receiveState(status: LightningReceiveRequest['status'], expired: boolean): State {
  switch (status) {
    case 'LIGHTNING_PAYMENT_RECEIVED':
    case 'TRANSFER_COMPLETED':
      return 'settled';
    case 'TRANSFER_CREATION_FAILED':
    case 'REFUND_SIGNING_COMMITMENTS_QUERYING_FAILED':
    case 'REFUND_SIGNING_FAILED':
    case 'PAYMENT_PREIMAGE_RECOVERING_FAILED':
    case 'TRANSFER_FAILED':
      return expired ? 'expired' : 'failed';
    case 'INVOICE_CREATED':
      return expired ? 'expired' : 'pending';
    default:
      // An HTLC can still be in flight after invoice expiry. Recovering its secret is not settlement.
      return 'pending';
  }
}

function isLightningRequest(row: UserRequest): row is LightningRequest {
  return row.network === BitcoinNetwork.MAINNET &&
    ((row.typename === 'LightningReceiveRequest' && 'invoice' in row) ||
     (row.typename === 'LightningSendRequest' && 'encodedInvoice' in row));
}

function seconds(iso: string): number {
  return Math.floor(Date.parse(iso) / 1000);
}

interface Candidate {
  id: string;
  record: LightningHistoryRecord;
  sparkInvoice?: string;
  invoiceAmount: number;
  walletCredit: boolean;
}

function candidate(request: LightningRequest, created_at: number, now: number, transfer?: WalletTransfer): Candidate | undefined {
  const received = 'invoice' in request ? request.invoice : undefined;
  const details = readHistoryInvoice('encodedInvoice' in request ? request.encodedInvoice : request.invoice.encodedInvoice);
  const payment_hash = received?.paymentHash?.toLowerCase() ?? details?.paymentHash;
  if (!payment_hash || !/^[a-f0-9]{64}$/.test(payment_hash) || (details && payment_hash !== details.paymentHash)) return;

  const expires_at = details?.expiresAt ?? (received && seconds(received.expiresAt));
  const incoming = 'invoice' in request;
  const requestState = incoming ? receiveState(request.status, expires_at !== undefined && expires_at <= now) : sparkSendState(request.status);
  const receivedMsats = (transfer?.valueReceivedByWallet ?? 0) * 1000;
  const credited = Number.isSafeInteger(receivedMsats) && receivedMsats > 0 &&
    (requestState === 'settled' || transfer?.status === 'TRANSFER_STATUS_COMPLETED');
  const state = credited ? 'settled' : requestState;
  const fee = incoming ? 0 : sparkAmountMsats(request.fee);
  const fees_paid = state === 'settled' ? fee : 0;
  if (fees_paid === undefined) return;
  const invoiceAmount = details?.msats ?? sparkAmountMsats(received?.amount) ?? 0;
  let amount = credited ? receivedMsats : invoiceAmount;
  if (!amount) {
    const total = sparkAmountMsats(request.transfer?.totalAmount);
    // For a zero-amount send Spark selects leaves for amountSatsToSend + fee.
    amount = total !== undefined && fee !== undefined ? total - fee : 0;
    if (amount < 0 || (state === 'settled' && amount === 0)) return;
  }
  const settled = state === 'settled';
  const updated = credited && transfer?.updatedTime ? Math.floor(transfer.updatedTime.getTime() / 1000)
    : requestState === 'settled' ? seconds(request.updatedAt) : undefined;
  const item: Candidate = {
    id: request.id, invoiceAmount, walletCredit: credited,
    sparkInvoice: incoming && !settled ? request.sparkInvoice ?? details?.sparkInvoice : undefined,
    record: {
      type: incoming ? 'incoming' : 'outgoing', state, payment_hash, amount, fees_paid, created_at,
      invoice: details?.invoice, description: details?.description ?? received?.memo, description_hash: details?.descriptionHash,
      expires_at: Number.isFinite(expires_at) ? expires_at : undefined,
      settled_at: updated !== undefined && updated >= created_at ? updated : undefined,
      preimage: requestState === 'settled' ? verifiedPreimage(request.paymentPreimage, payment_hash) : undefined,
    },
  };
  rememberHistoryRefs(item.record, transfer?.id ?? request.transfer?.sparkId, ('sparkInvoice' in request ? request.sparkInvoice : undefined) ?? details?.sparkInvoice);
  return item;
}

/** The SDK's read methods don't take an AbortSignal. Stop waiting for the current read and issuing further reads. */
async function read<T>(signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let abort!: () => void;
  const aborted = new Promise<never>((_, reject) => { abort = () => reject(signal.reason); });
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await Promise.race([operation(), aborted]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

function transferUuid(bytes: Uint8Array) {
  if (bytes.length === 16) return hex.encode(bytes).replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
}

async function applySparkFulfillments(wallet: HistoryWallet, candidates: Candidate[], signal: AbortSignal) {
  const invoices = new Set<string>();
  for (const { sparkInvoice } of candidates) {
    if (!sparkInvoice) continue;
    try {
      if (decodeSparkAddress(sparkInvoice, 'MAINNET').sparkInvoiceFields?.paymentType?.type === 'sats') invoices.add(sparkInvoice);
    } catch {
      // Only a per-invoice sats fallback can identify a direct fulfillment.
    }
  }
  if (!invoices.size) return;
  const { invoiceStatuses } = await read(signal, () => wallet.querySparkInvoices([...invoices]));
  const finalized = new Map(invoiceStatuses.filter((entry) => entry.status === InvoiceStatus.FINALIZED).map((entry) => [entry.invoice, entry]));
  for (const item of candidates) {
    const match = item.sparkInvoice && finalized.get(item.sparkInvoice);
    if (!match) continue;
    // A Spark fulfillment has no Lightning settlement timestamp or Lightning preimage.
    item.record.state = 'settled';
    item.record.amount = item.invoiceAmount;
    const leg = match.transferType;
    const id = leg?.$case === 'satsTransfer' && transferUuid(leg.satsTransfer.transferId);
    if (!id) continue;
    rememberHistoryRefs(item.record, id, item.sparkInvoice);
    if (item.invoiceAmount > 0) continue;
    const transfer = await read(signal, () => wallet.getTransfer(id));
    const msats = (transfer?.valueReceivedByWallet ?? 0) * 1000;
    if (Number.isSafeInteger(msats) && msats > 0) {
      item.record.amount = msats;
      const updated = transfer?.updatedTime?.getTime();
      if (updated !== undefined && Number.isFinite(updated)) item.record.settled_at = Math.floor(updated / 1000);
    }
  }
}

function compare(a: Candidate, b: Candidate): number {
  return b.record.created_at - a.record.created_at || a.record.payment_hash.localeCompare(b.record.payment_hash) ||
    Number(b.record.state === 'settled') - Number(a.record.state === 'settled') ||
    Number(b.walletCredit) - Number(a.walletCredit) || a.id.localeCompare(b.id);
}

interface HistoryPage {
  entries: { request: LightningRequest; transfer?: WalletTransfer }[];
  direct?: DirectCredit[];
  /** Upper bound on invoice/request creation time in pages still to be read. */
  remainingThrough: number;
}

const PAGE_SIZE = 50;

async function* requestPages(wallet: HistoryWallet, type: WalletHistoryQuery['type'], signal: AbortSignal): AsyncGenerator<HistoryPage> {
  const types: SparkUserRequestType[] = [];
  if (type !== 'outgoing') types.push(SparkUserRequestType.LIGHTNING_RECEIVE);
  if (type !== 'incoming') types.push(SparkUserRequestType.LIGHTNING_SEND);
  const cursors = new Set<string>();
  let after: string | undefined;
  let newestFirst = true;
  let last = Infinity;
  while (true) {
    const page = await read(signal, () => wallet.getUserRequests({ first: PAGE_SIZE, after, types, networks: [BitcoinNetwork.MAINNET] }));
    if (!page) throw new Error('Spark request history is unavailable.');
    for (const row of page.entities) {
      const time = seconds(row.createdAt);
      if (!Number.isFinite(time) || time > last) newestFirst = false;
      last = time;
    }
    const more = page.pageInfo.hasNextPage;
    yield {
      entries: page.entities.filter(isLightningRequest).map(request => ({ request })),
      remainingThrough: more ? (newestFirst ? last : Infinity) : -Infinity,
    };
    if (!more) return;
    after = page.pageInfo.endCursor;
    if (!after || cursors.has(after) || !page.entities.length) throw new Error('Spark request pagination did not advance.');
    cursors.add(after);
  }
}

interface DirectCredit {
  id: string;
  sparkInvoice?: string;
  amount: number;
  created_at: number;
  settled_at?: number;
}

async function* recipientPages(wallet: HistoryWallet, signal: AbortSignal, includeDirect: boolean): AsyncGenerator<HistoryPage> {
  // Anchor numeric SDK offsets against new arrivals. An invoice inside the user's interval
  // may have been paid after 'until', so only apply that upper bound to the linked request.
  const snapshot = new Date(Date.now() + 1);
  let offset = 0;
  while (true) {
    const page = await read(signal, () => wallet.getTransfers(PAGE_SIZE, offset, undefined, snapshot));
    const entries: HistoryPage['entries'] = [];
    for (const transfer of page.transfers) {
      const request = transfer.userRequest;
      if (transfer.type === 'PREIMAGE_SWAP' && transfer.transferDirection === 'INCOMING' && request &&
          isLightningRequest(request) && 'invoice' in request) entries.push({ request, transfer });
    }
    // Spark orders transfers by creation time descending. The linked receive request precedes the transfer.
    const last = page.transfers.at(-1)?.createdTime;
    const more = page.offset !== -1;
    const direct = includeDirect ? page.transfers.flatMap(t => {
      if (t.type !== 'TRANSFER' || t.transferDirection !== 'INCOMING' || t.status !== 'TRANSFER_STATUS_COMPLETED' || !t.createdTime) return [];
      const amount = t.valueReceivedByWallet * 1000;
      const created_at = Math.floor(t.createdTime.getTime() / 1000);
      const settled_at = Math.floor((t.updatedTime?.getTime() ?? NaN) / 1000);
      return Number.isSafeInteger(amount) && amount > 0 && Number.isSafeInteger(created_at)
        ? [{ id: t.id, sparkInvoice: t.sparkInvoice, amount, created_at, settled_at: settled_at >= created_at ? settled_at : undefined }] : [];
    }) : undefined;
    yield { entries, direct,
      remainingThrough: more ? (last ? Math.floor(last.getTime() / 1000) : Infinity) : -Infinity };
    if (!more) return;
    if (!Number.isSafeInteger(page.offset) || page.offset <= offset || !page.transfers.length) throw new Error('Spark transfer pagination did not advance.');
    offset = page.offset;
  }
}

async function directPayments(wallet: HistoryWallet, rows: { row: DirectCredit; refs: SharedHistoryRef[] }[],
  query: WalletHistoryQuery, match: SharedHistoryMatch, signal: AbortSignal) {
  const hits = rows.map(({ row, refs }) => ({ row, hit: refs.map(ref => match([ref], query.paymentHash)).find(hit => hit?.paymentHash) }));
  const invoices = [...new Set(hits.flatMap(({ hit }) => hit?.kind === 'invoice' && hit.paymentHash ? [hit.value] : []))];
  const finalized = new Map<string, string>();
  if (invoices.length) {
    const { invoiceStatuses } = await read(signal, () => wallet.querySparkInvoices(invoices));
    for (const status of invoiceStatuses) {
      const leg = status.transferType;
      const id = leg?.$case === 'satsTransfer' && transferUuid(leg.satsTransfer.transferId);
      if (id && status.status === InvoiceStatus.FINALIZED) finalized.set(status.invoice, id);
    }
  }
  return hits.flatMap(({ row, hit }) => {
    // Only the issuer's confirmed incoming transfer binding can recover a BOLT11 payment hash.
    // An outgoing annotation, including one signed by the owner, cannot establish settlement.
    const hash = hit?.paymentHash?.toLowerCase();
    if (!hit || !hash || !/^[a-f0-9]{64}$/.test(hash) || (query.paymentHash && query.paymentHash !== hash)) return [];
    if (hit.kind === 'invoice' && finalized.get(hit.value) !== row.id) return [];
    const record: LightningHistoryRecord = { type: 'incoming', state: 'settled', payment_hash: hash, amount: row.amount,
      fees_paid: 0, created_at: row.created_at, settled_at: row.settled_at };
    return [{ record, id: row.id, invoiceAmount: row.amount, walletCredit: true, message: hit.message }];
  });
}

export async function listSparkLightningTransactions(wallet: HistoryWallet, query: WalletHistoryQuery, lookup?: SharedHistoryLookup): Promise<LightningHistoryRecord[]> {
  const signal = query.signal ?? AbortSignal.timeout(30_000);
  signal.throwIfAborted();
  if (!query.limit || query.from > query.until) return [];
  // A hold-only grant may look up its issued invoice. A transfer in the other
  // direction with the same payment hash is a different wallet record.
  const issuedHoldId = query.paymentHash && query.holdRequestId?.(query.paymentHash);
  const now = Math.floor(Date.now() / 1000);
  const needed = query.offset + query.limit;
  const streams = [requestPages(wallet, query.type, signal)];
  const direct: DirectCredit[] = [];
  if (query.type !== 'outgoing') streams.push(recipientPages(wallet, signal, !!lookup && !issuedHoldId));
  const sources = streams.map(pages => ({ pages, remainingThrough: Infinity }));
  let byHash = new Map<string, Candidate>();
  let cutoff = query.from;
  let identity: string | undefined;
  // Advance each source until both have passed the requested window, including all ties at its boundary.
  while (sources.some(source => source.remainingThrough >= cutoff)) {
    const pages = await Promise.all(sources.filter(source => source.remainingThrough >= cutoff)
      .map(async source => ({ source, page: await source.pages.next() })));
    for (const { source, page } of pages) {
      if (page.done) {
        source.remainingThrough = -Infinity;
        continue;
      }
      source.remainingThrough = page.value.remainingThrough;
      const candidates: Candidate[] = [];
      for (const { request, transfer } of page.value.entries) {
        const time = seconds(request.createdAt);
        if (!Number.isFinite(time) || time < cutoff || time > query.until) continue;
        const incoming = 'invoice' in request;
        if (issuedHoldId && (!incoming || request.id !== issuedHoldId)) continue;
        if (query.type && query.type !== (incoming ? 'incoming' : 'outgoing')) continue;
        if (incoming && request.receiverIdentityPublicKey) {
          identity ??= await read(signal, () => wallet.getIdentityPublicKey());
          if (identity.toLowerCase() !== request.receiverIdentityPublicKey.toLowerCase()) continue;
        }
        const item = candidate(request, time, now, transfer);
        if (!item || (query.paymentHash && item.record.payment_hash !== query.paymentHash)) continue;
        if (incoming && query.unpaid && (item.record.state === 'pending' || item.record.state === 'expired') &&
            query.holdRequestId?.(item.record.payment_hash) === request.id &&
            await read(signal, () => sparkHoldAccepted(wallet, request))) {
          item.record.state = 'accepted';
        }
        candidates.push(item);
      }
      await applySparkFulfillments(wallet, candidates, signal);
      if (page.value.direct) direct.push(...page.value.direct.filter(row => row.created_at >= cutoff && row.created_at <= query.until));
      for (const item of candidates) {
        const record = item.record;
        if (record.state === 'settled') {
          if (!record.amount) continue;
        } else if (!(record.type === 'incoming' ? query.unpaid : query.unpaidOutgoing)) continue;
        const key = record.type + '/' + record.payment_hash;
        const existing = byHash.get(key);
        if (!existing || compare(item, existing) < 0) byHash.set(key, item);
      }
      if (byHash.size >= needed) {
        const best = [...byHash.values()].sort(compare).slice(0, needed);
        cutoff = best[best.length - 1].record.created_at;
        byHash = new Map(best.map(item => [item.record.type + '/' + item.record.payment_hash, item]));
      }
    }
  }
  signal.throwIfAborted();
  const page = (items: Map<string, Candidate>) => [...items.values()].sort(compare).slice(query.offset, needed).map(item => item.record);
  const ordinary = page(byHash);
  if (!lookup) return ordinary;
  // Optional reads get their own total budget, including a slow or unresponsive bridge.
  const optional = AbortSignal.any([signal, AbortSignal.timeout(2000)]);
  try {
    return await read(optional, async () => {
      const credits = direct.filter(row => row.created_at >= cutoff)
        .map(row => ({ row, refs: sharedHistoryRefs('incoming', undefined, row.id, row.sparkInvoice) }));
      if (!credits.length) return enrichSharedHistory(ordinary, lookup, optional);
      const refs = credits.flatMap(credit => credit.refs);
      for (const item of byHash.values()) refs.push(...historyRowRefs(item.record));
      const match = await lookupSharedHistory(refs, lookup, optional);
      const notes = new Map<LightningHistoryRecord, string>();
      for (const item of await directPayments(wallet, credits, query, match, optional)) {
        const key = 'incoming/' + item.record.payment_hash;
        const existing = byHash.get(key);
        if (!existing) byHash.set(key, item);
        notes.set(existing?.record ?? item.record, item.message);
      }
      return applyHistoryComments(page(byHash), match, notes);
    });
  } catch {
    signal.throwIfAborted();
    return ordinary;
  }
}
