import type { LightningHistoryRecord } from './types';

export interface SharedHistoryRef {
  kind: 'hash' | 'invoice' | 'transfer' | 'outgoing-hash' | 'outgoing-transfer';
  value: string;
}
export interface SharedHistoryHit extends SharedHistoryRef {
  message: string;
  paymentHash?: string;
}
export type SharedHistoryLookup = (refs: SharedHistoryRef[], signal?: AbortSignal) => Promise<SharedHistoryHit[]>;
export type SharedHistoryMatch = (refs: SharedHistoryRef[], paymentHash?: string) => SharedHistoryHit | undefined;

const hex32 = /^[a-f0-9]{64}$/i;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const invoice = /^(?:spark|sp)1[ac-hj-np-z02-9]{20,1024}$/i;

export function sharedHistoryRefs(direction: 'incoming' | 'outgoing', hash?: string, transfer?: string, sparkInvoice?: string) {
  const refs: SharedHistoryRef[] = [];
  if (hash && hex32.test(hash)) refs.push({ kind: direction === 'incoming' ? 'hash' : 'outgoing-hash', value: hash.toLowerCase() });
  if (transfer && uuid.test(transfer)) refs.push({ kind: direction === 'incoming' ? 'transfer' : 'outgoing-transfer', value: transfer.toLowerCase() });
  if (direction === 'incoming' && sparkInvoice && invoice.test(sparkInvoice)) refs.push({ kind: 'invoice', value: sparkInvoice.toLowerCase() });
  return refs;
}

const aliases = new WeakMap<LightningHistoryRecord, SharedHistoryRef[]>();
export function rememberHistoryRefs(row: LightningHistoryRecord, transfer?: string, sparkInvoice?: string) {
  aliases.set(row, sharedHistoryRefs(row.type, row.payment_hash, transfer, sparkInvoice));
}
/** Exact SDK aliases are kept off the wire. Plain records from older snapshots still have their hash. */
export function historyRowRefs(row: LightningHistoryRecord) {
  return aliases.get(row) ?? sharedHistoryRefs(row.type, row.payment_hash);
}

const key = (ref: SharedHistoryRef) => ref.kind + '/' + ref.value;
export async function lookupSharedHistory(refs: SharedHistoryRef[], lookup: SharedHistoryLookup, signal?: AbortSignal) {
  const unique = [...new Map(refs.map(ref => [key(ref), ref])).values()];
  const hits = new Map<string, SharedHistoryHit>();
  let offset = 0;
  async function readBatches() {
    while (offset < unique.length) {
      signal?.throwIfAborted();
      const batch = unique.slice(offset, offset + 96);
      offset += batch.length;
      const wanted = new Set(batch.map(key));
      try {
        for (const hit of await lookup(batch, signal)) {
          if (hit && wanted.has(key(hit)) && typeof hit.message === 'string' && hit.message.trim()) hits.set(key(hit), hit);
        }
      } catch {
        signal?.throwIfAborted();
        return;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, Math.ceil(unique.length / 96)) }, readBatches));
  return (refs: SharedHistoryRef[], hash?: string) => refs.map(ref => hits.get(key(ref)))
    .find(hit => hit && (!hit.paymentHash || !hash || hit.paymentHash.toLowerCase() === hash));
}

function visibleDescription(value?: string) {
  if (!value?.trim()) return;
  if (/^[{[]/.test(value.trimStart())) {
    try { JSON.parse(value); return; } catch { /* A bracketed human note. */ }
  }
  return value;
}

export function withSharedComment(row: LightningHistoryRecord, message: string): LightningHistoryRecord {
  const enriched = { ...row, description: visibleDescription(row.description), metadata: { ...row.metadata, comment: message } };
  const refs = aliases.get(row);
  if (refs) aliases.set(enriched, refs);
  return enriched;
}

export async function enrichSharedHistory(rows: LightningHistoryRecord[], lookup: SharedHistoryLookup, signal?: AbortSignal) {
  const match = await lookupSharedHistory(rows.flatMap(historyRowRefs), lookup, signal);
  return applyHistoryComments(rows, match);
}

export function applyHistoryComments(rows: LightningHistoryRecord[], match: SharedHistoryMatch, direct?: Map<LightningHistoryRecord, string>) {
  const encoder = new TextEncoder();
  const summarySize = ({ invoice: _invoice, ...summary }: LightningHistoryRecord) => encoder.encode(JSON.stringify(summary)).length;
  let bytes = 2 + Math.max(0, rows.length - 1) + rows.reduce((sum, row) => sum + summarySize(row), 0);
  return rows.map(row => {
    const message = direct?.get(row) ?? match(historyRowRefs(row), row.payment_hash)?.message;
    if (!message) return row;
    const enriched = withSharedComment(row, message);
    // Optional notes must not push a working list past the relay's response budget.
    const delta = summarySize(enriched) - summarySize(row);
    if (rows.length > 1 && bytes + delta > 40_000) return row;
    bytes += delta;
    return enriched;
  });
}
