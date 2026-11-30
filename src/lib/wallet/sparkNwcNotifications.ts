import type { NostrEvent, NSecSigner } from '@nostrify/nostrify';

import type { SparkConnection } from './sparkConnections';
import type { LightningHistoryRecord, WalletBackend } from './types';

/** Per grant. Stage both signed variants atomically, then retire each only after its relay ACK. */
export interface HostedNotificationStore {
  cursor(): { enrolled: number; from: number; lastFull: number };
  advance(from: number, lastFull: number): void;
  state(key: string): 'pending' | 'staged' | undefined;
  pending(key: string): void;
  stage(key: string, events: NostrEvent[]): void;
  outbox(): NostrEvent[];
  ack(id: string): void;
}

interface Options {
  wallet: WalletBackend;
  grant: SparkConnection;
  signer: NSecSigner;
  store: HostedNotificationStore;
  signal: AbortSignal;
  isActive?: () => boolean;
  publish(event: NostrEvent): Promise<void>;
}

const seconds = () => Math.floor(Date.now() / 1000);
const pageSize = 50;
const validNumber = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** History is indexed by invoice creation, while notifications describe settlement. Revisit unpaid
 * invoices and periodically reconcile older pages for late-indexed Spark transfers. */
async function scan(options: Options, active: () => boolean) {
  const { wallet, grant, signer, store, signal } = options;
  const list = wallet.listLightningTransactions;
  if (!list || !active()) return;
  const { enrolled, from, lastFull } = store.cursor();
  const until = seconds();
  const full = !lastFull || until - lastFull >= 3600;
  let nextFrom = Math.max(0, until - 120);
  let pageEnd = until;
  let offset = 0;
  while (active()) {
    const page = await list.call(wallet, {
      from: full ? 0 : from, until: pageEnd, offset, limit: pageSize, unpaid: true, unpaidOutgoing: true,
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    });
    for (const tx of page) {
      if (!active()) return;
      if (!validNumber(tx.created_at) || tx.created_at > until || !/^[0-9a-f]{64}$/.test(tx.payment_hash) ||
        (tx.type !== 'incoming' && tx.type !== 'outgoing')) continue;
      const key = tx.type + ':' + tx.payment_hash;
      if (tx.state === 'pending' || tx.state === 'accepted') {
        nextFrom = Math.min(nextFrom, tx.created_at);
        store.pending(key);
        continue;
      }
      if (tx.state !== 'settled' || !validNumber(tx.amount) || !tx.amount || !validNumber(tx.fees_paid)) continue;
      const state = store.state(key);
      if (state === 'staged') continue;
      if (tx.settled_at !== undefined) {
        if (!validNumber(tx.settled_at) || tx.settled_at < enrolled || tx.settled_at > until || tx.settled_at < tx.created_at) continue;
        // Second-resolution timestamps alone cannot order this payment against grant creation.
        if (tx.settled_at === enrolled && state !== 'pending') continue;
      } else if (tx.created_at <= enrolled && state !== 'pending') continue;
      const events = await signSettlement(tx, signer, grant.client, active);
      if (!events || !active()) return;
      store.stage(key, events);
    }
    if (page.length < pageSize) break;
    // Keyset pagination for creation time, with an offset only inside a group of same-second invoices.
    const oldest = page[page.length - 1].created_at;
    if (!validNumber(oldest) || oldest > pageEnd) throw new Error('Spark history pagination did not advance.');
    offset = (oldest === pageEnd ? offset : 0) + page.filter(tx => tx.created_at === oldest).length;
    pageEnd = oldest;
  }
  if (active()) store.advance(nextFrom, full ? until : lastFull);
}

async function signSettlement(tx: LightningHistoryRecord, signer: NSecSigner, client: string, active: () => boolean) {
  const content = JSON.stringify({
    notification_type: tx.type === 'incoming' ? 'payment_received' : 'payment_sent', notification: tx,
  });
  const events: NostrEvent[] = [];
  for (const [kind, cipher] of [[23197, signer.nip44], [23196, signer.nip04]] as const) {
    if (!active()) return;
    const encrypted = await cipher.encrypt(client, content);
    if (!active()) return;
    events.push(await signer.signEvent({ kind, created_at: seconds(), tags: [['p', client]], content: encrypted }));
  }
  return events;
}

async function flush({ store, publish }: Options, active: () => boolean) {
  while (active()) {
    const events = store.outbox();
    if (!events.length) return;
    for (const event of events) {
      if (!active()) return;
      await publish(event);
      if (!active()) return;
      store.ack(event.id);
    }
  }
}

/** Run on an acknowledged relay connection. SDK events wake the scan, never constitute settlement proof. */
export async function serveSparkNotifications(options: Options) {
  const { wallet, grant, signer, signal, isActive } = options;
  const active = () => !signal.aborted && isActive?.() !== false;
  if (!grant.allowHistory || wallet.kind !== 'spark' || !wallet.listLightningTransactions || !active()) return;
  if (await signer.getPublicKey() !== grant.id) throw new Error('Invalid notification signer.');
  let wake: (() => void) | undefined;
  let changed = false;
  const notify = () => { changed = true; wake?.(); };
  const unsubscribe = wallet.subscribe?.(notify);
  signal.addEventListener('abort', notify);
  try {
    while (active()) {
      changed = false;
      await flush(options, active);
      try {
        await scan(options, active);
      } catch {
        // Leave the durable cursor in place on incomplete SDK reads. Retry without disconnecting healthy NWC requests.
      }
      await flush(options, active);
      if (!active()) break;
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, changed ? 1000 : 30_000);
        wake = () => { clearTimeout(timer); resolve(); };
      });
      wake = undefined;
    }
  } finally {
    unsubscribe?.();
    signal.removeEventListener('abort', notify);
  }
}
