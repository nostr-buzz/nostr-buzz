import { NwcMethodError, nwcBalance, withNwcHistoryMessages } from '@/lib/wallet/sparkNwcMethods';
import type { LightningHistoryRecord, WalletBackend, WalletHistoryQuery } from '@/lib/wallet/types';

const historyLimit = 200;

export interface SparkAccountSnapshot {
  asOf: number;
  balance?: { balance: number };
  history?: { rows: LightningHistoryRecord[]; complete: boolean };
}

/** An unavailable field stays absent; a confirmed zero or empty history is valid data. */
export async function readAccountSnapshot(wallet: WalletBackend, allowHistory: boolean, signal: AbortSignal): Promise<SparkAccountSnapshot> {
  const asOf = Date.now();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  const snapshot: SparkAccountSnapshot = { asOf };
  const balance = wallet.getBalance().then(sats => { if (!deadline.aborted) snapshot.balance = nwcBalance(sats); });
  const history = allowHistory && wallet.listLightningTransactions?.({
    from: 0, until: Math.floor(asOf / 1000), offset: 0, limit: historyLimit + 1, unpaid: true, unpaidOutgoing: true, signal: deadline,
  }).then(async rows => {
    const page = await withNwcHistoryMessages(wallet, rows.slice(0, historyLimit), deadline);
    if (!deadline.aborted) snapshot.history = { rows: page, complete: rows.length <= historyLimit };
  });
  let stop!: () => void;
  try {
    await Promise.race([
      Promise.allSettled([balance, history]),
      new Promise<void>(resolve => {
        stop = resolve;
        if (deadline.aborted) resolve();
        else deadline.addEventListener('abort', stop, { once: true });
      }),
    ]);
  } finally {
    deadline.removeEventListener('abort', stop);
  }
  signal.throwIfAborted();
  return snapshot;
}

export function snapshotTransactions(snapshot: SparkAccountSnapshot, query: WalletHistoryQuery) {
  const history = snapshot.history;
  if (!history) throw new NwcMethodError('INTERNAL', 'Open nostr.buzz and sync transaction history again.');
  const rows = history.rows.filter(row =>
    (!query.paymentHash || row.payment_hash === query.paymentHash) &&
    row.created_at >= query.from && row.created_at <= query.until &&
    (!query.type || row.type === query.type) &&
    (row.state === 'settled' || (row.type === 'incoming' ? query.unpaid : query.unpaidOutgoing)));
  // A filtered or deep page is only valid if the synced slice covers the whole requested window.
  const oldest = history.rows.at(-1);
  if (!history.complete && oldest && query.from <= oldest.created_at && rows.length < query.offset + query.limit) {
    throw new NwcMethodError('OTHER', 'Keep nostr.buzz in the foreground to read older transactions.');
  }
  return rows.slice(query.offset, query.offset + query.limit);
}
