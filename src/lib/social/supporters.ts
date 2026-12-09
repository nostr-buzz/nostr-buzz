import { sha256 } from '@noble/hashes/sha2.js';
import type { NostrEvent, NostrFilter, NPool, NRelay } from '@nostrify/nostrify';
import { hex } from '@scure/base';
import type { QueryClient } from '@tanstack/react-query';
import { lookupLightningAddress } from '@/lib/nip05';
import { parseZapNotification } from '@/lib/social/zapNotification';
import { fetchLnurlPay } from '@/lib/zap';

export const SUPPORT_ADDRESS = 'nostr.buzz@nostr.buzz';
const supportService = 'https://push.nostr.buzz';
const supportPath = '/.well-known/lnurlp/nostr.buzz';
export const SUPPORT_LNURL = supportService + supportPath;
export function isSupportLnurl(url: string) {
  const normalized = url.toLowerCase().replace(/\/$/, '');
  return normalized === SUPPORT_LNURL || normalized === 'https://nostr.buzz' + supportPath;
}
export const SUPPORT_RECIPIENT = 'ac4ceef450def19ff690bf640ca6f29df1be47490876513094c79dfbc38985df';
const receiptRelays = ['wss://relay.primal.net/', 'wss://relay.damus.io/', 'wss://nos.lol/', 'wss://relay.ditto.pub/'];

export type Supporter = ({ pubkey: string } | { pubkey: null; id: string }) & { sats: number; message?: string };
type Payment = { row: Supporter; createdAt: number };
type ReceiptHistory = { payments: Map<string, Payment>; cursors: Map<string, number> };

/** Call only after verifying the receipt and its invoice commitment to this signed request. */
function anonymousMessage(receipt: NostrEvent): string {
  const description = receipt.tags.find(([name]) => name === 'description')!;
  const request = JSON.parse(description[1]) as NostrEvent;
  const markers = request.tags.filter(([name]) => name === 'anon');
  if (!markers.length || [...markers, ...receipt.tags].some(tag => tag[0] === 'anon' && tag.length !== 1)) return '';
  return request.content.trim();
}

async function readReceipts(relay: NRelay, issuer: string, since: number, now: number, payments: Map<string, Payment>, signal: AbortSignal) {
  const limit = 128;
  let until = now;
  while (until >= since) {
    const filter: NostrFilter = { kinds: [9735], authors: [issuer], '#p': [SUPPORT_RECIPIENT], since, until, limit };
    let count = 0;
    let oldest = until;
    let complete = false;
    for await (const msg of relay.req([filter], { signal })) {
      if (msg[0] === 'EOSE') { complete = true; break; }
      if (msg[0] !== 'EVENT') break;
      const receipt = msg[2];
      count++;
      oldest = Math.min(oldest, receipt.created_at);
      const zap = parseZapNotification(receipt, SUPPORT_RECIPIENT, [issuer]);
      if (zap && Number.isSafeInteger(zap.sats) && !payments.has(zap.paymentHash)) {
        const actor = zap.anonymous
          ? { pubkey: null, id: hex.encode(sha256(new TextEncoder().encode('nostr.buzz/supporter/v1/' + zap.paymentHash))) }
          : { pubkey: zap.actor };
        const message = zap.anonymous ? anonymousMessage(receipt) : zap.comment;
        payments.set(zap.paymentHash, { row: { ...actor, sats: zap.sats, ...(message && { message }) }, createdAt: receipt.created_at });
      }
    }
    if (!complete) throw new Error('Incomplete relay history');
    // A relay may cap a page below our requested limit. Only an empty page
    // or reaching the lower time boundary establishes the end of history.
    if (!count || oldest === since) return;
    until = oldest < until ? oldest : until - 1;
  }
}

/** The wallet that signs nostr.buzz zap receipts, from its own LNURL descriptor. */
async function receiptIssuer(client: QueryClient): Promise<string> {
  const descriptor = await client.fetchQuery({ queryKey: ['lnurl-pay', SUPPORT_LNURL], staleTime: 60_000, retry: false,
    queryFn: ({ signal }) => fetchLnurlPay(SUPPORT_LNURL, AbortSignal.any([signal, AbortSignal.timeout(8000)])) });
  if (!descriptor.nostrPubkey) throw new Error('Unverified receipt issuer');
  return descriptor.nostrPubkey;
}

/**
 * What one account has zapped nostr.buzz in total, from signed public zap receipts. A zap sent
 * anonymously can't count: nothing proves who sent it.
 */
export async function receiptSupport(nostr: Pick<NPool, 'group'>, client: QueryClient, pubkey: string, relays: string[], signal: AbortSignal): Promise<number> {
  const issuer = await receiptIssuer(client);
  const filter: NostrFilter = { kinds: [9735], authors: [issuer], '#p': [SUPPORT_RECIPIENT], '#P': [pubkey], limit: 500 };
  const receipts = await nostr.group([...new Set([...receiptRelays, ...relays])])
    .query([filter], { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
  const paid = new Map<string, number>();
  for (const receipt of receipts) {
    const zap = parseZapNotification(receipt, SUPPORT_RECIPIENT, [issuer]);
    if (zap && !zap.anonymous && zap.actor === pubkey && Number.isSafeInteger(zap.sats) && zap.sats > 0) paid.set(zap.paymentHash, zap.sats);
  }
  let total = 0;
  for (const sats of paid.values()) total += sats;
  return total;
}

export async function relayLeaderboard(nostr: Pick<NPool, 'relay'>, client: QueryClient, signal: AbortSignal) {
  const [descriptor, active] = await Promise.all([
    client.fetchQuery({ queryKey: ['lnurl-pay', SUPPORT_LNURL], staleTime: 60_000, retry: false,
      queryFn: ({ signal }) => fetchLnurlPay(SUPPORT_LNURL, AbortSignal.any([signal, AbortSignal.timeout(8000)])) }),
    // The public NIP-05 snapshot may lag and the owner's wallet address can differ from their profile name.
    client.fetchQuery({ queryKey: ['supporter-wallet', SUPPORT_ADDRESS, SUPPORT_RECIPIENT], staleTime: 60_000, retry: false,
      queryFn: async ({ signal }) => (await lookupLightningAddress(SUPPORT_RECIPIENT, signal, supportService)).address === SUPPORT_ADDRESS,
    }).catch(() => undefined),
  ]);
  const issuer = descriptor.nostrPubkey;
  if (!issuer) throw new Error('Unverified receipt issuer');
  const key = ['supporter-receipts', 2, SUPPORT_RECIPIENT, issuer];
  const previous = client.getQueryData<ReceiptHistory>(key);
  const payments = new Map(previous?.payments);
  const cursors = new Map(previous?.cursors);
  const now = Math.floor(Date.now() / 1000);
  const results = await Promise.allSettled(receiptRelays.map(async url => {
    const cursor = cursors.get(url) ?? 0;
    // Revisit the boundary for delayed events and backfill older history once a day.
    const since = Math.floor(cursor / 86400) === Math.floor(now / 86400) ? Math.max(0, cursor - 120) : 0;
    await readReceipts(nostr.relay(url), issuer, since, now, payments, AbortSignal.any([signal, AbortSignal.timeout(6500)]));
    cursors.set(url, now);
  }));
  signal.throwIfAborted();
  if (!results.some(result => result.status === 'fulfilled') && !payments.size) throw new Error('No receipt history available');
  client.setQueryData<ReceiptHistory>(key, { payments, cursors });
  const totals = new Map<string, { row: Supporter; messageAt: number; messageHash: string }>();
  for (const [hash, { row, createdAt }] of payments) {
    const actor = row.pubkey === null ? 'anon:' + row.id : row.pubkey;
    const total = totals.get(actor);
    if (!total) {
      totals.set(actor, { row: { ...row }, messageAt: row.message ? createdAt : -1, messageHash: hash });
      continue;
    }
    total.row.sats += row.sats;
    if (row.message && (createdAt > total.messageAt || (createdAt === total.messageAt && hash > total.messageHash))) {
      total.row.message = row.message;
      total.messageAt = createdAt;
      total.messageHash = hash;
    }
  }
  const supporters = [...totals].sort(([a, left], [b, right]) => right.row.sats - left.row.sats || (a < b ? -1 : 1))
    .slice(0, 100).map(([, total]) => total.row);
  return { address: SUPPORT_ADDRESS, recipient: SUPPORT_RECIPIENT, active, supporters, fromRelays: true };
}
