import { useCallback, useSyncExternalStore } from 'react';

const base = 'nostr-buzz:stories:';
const receiptKey = (owner: string) => base + owner + ':receipts';
const seenPrefix = (owner: string) => base + owner + ':seen:';
const marks = new Map<string, Map<string, number>>();
const receipts = new Map<string, boolean>();
const listeners = new Set<() => void>();

// Separate marks let two tabs record different slides without overwriting each other.
function readSeen(owner: string) {
  let active = marks.get(owner);
  if (!active) {
    active = new Map<string, number>();
    try {
      const prefix = seenPrefix(owner), now = Date.now() / 1000;
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(prefix)) continue;
        const expiry = Number(localStorage.getItem(key));
        if (expiry > now) active.set(key.slice(prefix.length), expiry);
        else localStorage.removeItem(key);
      }
    } catch { /* Browsing with storage disabled retains seen marks in memory. */ }
    marks.set(owner, active);
  }
  return active;
}

function announce() { for (const listener of listeners) listener(); }
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (event.key !== null && !event.key.startsWith(base)) return;
  marks.clear();
  receipts.clear();
  announce();
});
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function rememberStoryView(owner: string, id: string, expiresAt: number) {
  const previous = readSeen(owner);
  const now = Date.now() / 1000;
  if (expiresAt <= now || (previous.get(id) ?? 0) > now) return false;
  const next = new Map(previous);
  const prefix = seenPrefix(owner);
  for (const [key, expiry] of previous) if (expiry <= now) {
    next.delete(key);
    try { localStorage.removeItem(prefix + key); } catch { /* Memory-only mode. */ }
  }
  next.set(id, expiresAt);
  marks.set(owner, next);
  try { localStorage.setItem(prefix + id, String(expiresAt)); } catch { /* Memory-only mode. */ }
  announce();
  return true;
}

export function readReceiptPreference(owner: string) {
  if (receipts.has(owner)) return receipts.get(owner)!;
  try { return localStorage.getItem(receiptKey(owner)) === '1'; } catch { return false; }
}
export function useStoryPreferences(owner: string) {
  const entries = useSyncExternalStore(subscribe, () => readSeen(owner));
  const enabled = useSyncExternalStore(subscribe, () => readReceiptPreference(owner));
  const setEnabled = useCallback((on: boolean) => {
    receipts.set(owner, on);
    try {
      if (on) localStorage.setItem(receiptKey(owner), '1');
      else localStorage.removeItem(receiptKey(owner));
    } catch { /* Memory-only mode. */ }
    announce();
  }, [owner]);
  return { entries, enabled, setEnabled };
}
