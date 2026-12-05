import type { NostrFilter, NPool, NRelay } from '@nostrify/nostrify';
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

type Payment = { pubkey: string; sats: number };
type ReceiptHistory = { payments: Map<string, Payment>; cursors: Map<string, number> };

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
      if (zap && !zap.anonymous && Number.isSafeInteger(zap.sats) && !payments.has(zap.paymentHash)) {
        payments.set(zap.paymentHash, { pubkey: zap.actor, sats: zap.sats });
      }
    }
    if (!complete) throw new Error('Incomplete relay history');
    // A relay may cap a page below our requested limit. Only an empty page
    // or reaching the lower time boundary establishes the end of history.
    if (!count || oldest === since) return;
    until = oldest < until ? oldest : until - 1;
  }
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
  const key = ['supporter-receipts', SUPPORT_RECIPIENT, issuer];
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
  const totals = new Map<string, number>();
  for (const { pubkey, sats } of payments.values()) totals.set(pubkey, (totals.get(pubkey) ?? 0) + sats);
  const supporters = [...totals].map(([pubkey, sats]) => ({ pubkey, sats }))
    .sort((a, b) => b.sats - a.sats || a.pubkey.localeCompare(b.pubkey)).slice(0, 100);
  return { address: SUPPORT_ADDRESS, recipient: SUPPORT_RECIPIENT, active, supporters, fromRelays: true };
}
