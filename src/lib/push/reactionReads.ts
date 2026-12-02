import { useCallback, useSyncExternalStore } from 'react';
import { storedReadSession, syncReadMarks } from './dmReads';
import {
  closeExactNotifications, exactReads, EXACT_READ_LIMIT, EXACT_READ_SYNC, EXACT_READ_TTL, isReceiptId,
  type ExactRead,
} from './store';

const CHANNEL = 'nostr-buzz:exact-reads-v1';
const EMPTY: ReadonlySet<string> = new Set();
interface View {
  ids: ReadonlySet<string>;
  listeners: Set<() => void>;
  version: number;
}
const views = new Map<string, View>();
let channel: BroadcastChannel | undefined;

function refresh(owner: string) {
  const view = views.get(owner);
  if (!view) return;
  const version = ++view.version;
  void exactReads(owner).then(rows => {
    if (views.get(owner) !== view || view.version !== version) return;
    if (rows.length === view.ids.size && rows.every(row => view.ids.has(row.id))) return;
    view.ids = new Set(rows.map(row => row.id));
    for (const listener of view.listeners) listener();
  }).catch(() => { /* A focus or later commit retries hydration. */ });
}

function onStorage(event: StorageEvent) {
  if (event.key === CHANNEL && isReceiptId(event.newValue?.slice(0, 64))) refresh(event.newValue!.slice(0, 64));
}
function refreshVisible() { for (const owner of views.keys()) refresh(owner); }

export function subscribeReactionReads(owner: string | undefined, listener: () => void): () => void {
  if (!isReceiptId(owner)) return () => {};
  if (!views.size) {
    try {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = event => { if (isReceiptId(event.data)) refresh(event.data); };
    } catch { /* Storage events also wake sibling windows. */ }
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', refreshVisible);
  }
  let view = views.get(owner);
  if (!view) {
    view = { ids: EMPTY, listeners: new Set(), version: 0 };
    views.set(owner, view);
    refresh(owner);
  }
  view.listeners.add(listener);
  return () => {
    view.listeners.delete(listener);
    if (!view.listeners.size) {
      views.delete(owner);
    }
    if (!views.size) {
      channel?.close();
      channel = undefined;
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', refreshVisible);
    }
  };
}

export function getReactionReadIds(owner: string | undefined): ReadonlySet<string> {
  return (owner && views.get(owner)?.ids) || EMPTY;
}

export function useReactionReadIds(owner: string | undefined): ReadonlySet<string> {
  const subscribe = useCallback((notify: () => void) => subscribeReactionReads(owner, notify), [owner]);
  const snapshot = useCallback(() => getReactionReadIds(owner), [owner]);
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

async function saveReads(owner: string, ids: readonly string[], confirmed: boolean): Promise<void> {
  if (!isReceiptId(owner) || !ids.length) return;
  const wanted = new Set<string>();
  for (const id of ids) {
    if (isReceiptId(id)) wanted.add(id);
    if (wanted.size > EXACT_READ_LIMIT) throw new RangeError('Too many read receipts in one batch');
  }
  if (!wanted.size) return;
  let changed = false;
  await exactReads(owner, rows => {
    const known = new Set(rows.map(row => row.id));
    const retryUntil = Date.now() + EXACT_READ_TTL;
    const fresh: ExactRead[] = [];
    for (const id of wanted) if (!known.has(id)) fresh.push({ id, retryUntil, pending: !confirmed });
    changed = fresh.length > 0;
    const acknowledged = confirmed && rows.some(row => row.pending && wanted.has(row.id))
      ? rows.map(row => row.pending && wanted.has(row.id) ? { ...row, pending: false } : row)
      : rows;
    if (!changed) return acknowledged;
    let overflow = rows.length + fresh.length - EXACT_READ_LIMIT;
    const retained = acknowledged.filter(row => {
      if (overflow <= 0 || row.pending || wanted.has(row.id)) return true;
      overflow--;
      return false;
    });
    if (overflow > 0) throw new Error('Read receipts are waiting to sync. Retry after reconnecting.');
    return [...retained, ...fresh];
  });
  if (!changed) return;
  refresh(owner);
  try {
    const bus = channel ?? new BroadcastChannel(CHANNEL);
    bus.postMessage(owner);
    if (bus !== channel) bus.close();
  } catch {
    try { localStorage.setItem(CHANNEL, owner + ':' + crypto.randomUUID()); } catch { /* Focus also reloads IDB. */ }
  }
  void navigator.serviceWorker?.getRegistration('/').then(async registration => {
    if (!registration) return;
    // A browser with Background Sync can replay an offline read after the last tab closes.
    if (!confirmed && !navigator.onLine && 'sync' in registration) {
      const sync = registration.sync as { register(tag: string): Promise<void> };
      void sync.register(EXACT_READ_SYNC + owner).catch(() => {});
    }
    await closeExactNotifications(registration, owner, wanted);
  }).catch(() => {});
}

/** Resolve after the local read and the pending server acknowledgment commit together. */
export async function recordVisibleReactions(owner: string, ids: readonly string[]): Promise<void> {
  return saveReads(owner, ids, false);
}

/** Merge exact reads already acknowledged by the account server, without enqueuing a write. */
export function cacheConfirmedReactionReads(owner: string, ids: readonly string[]): Promise<void> {
  return saveReads(owner, ids, true);
}

/** Check only candidate IDs from this account's feed. Never starts a signing session. */
export async function reconcileReactionReads(owner: string, ids: readonly string[], signal?: AbortSignal): Promise<void> {
  if (!isReceiptId(owner) || !ids.length) return;
  const session = await storedReadSession(owner);
  if (!session || session.expires <= Date.now()) return;
  const known = new Set((await exactReads(owner)).map(row => row.id));
  const candidates = [...new Set(ids.slice(0, EXACT_READ_LIMIT).filter(id => isReceiptId(id) && !known.has(id)))];
  for (let i = 0; i < candidates.length; i += 128) {
    signal?.throwIfAborted();
    const batch = candidates.slice(i, i + 128);
    const { seen } = await syncReadMarks(session, [], [], undefined, signal, undefined, batch);
    signal?.throwIfAborted();
    if (!Array.isArray(seen)) return;
    await cacheConfirmedReactionReads(owner, seen.filter(id => batch.includes(id)));
  }
}
