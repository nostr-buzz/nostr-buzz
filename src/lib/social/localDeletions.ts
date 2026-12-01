// Store one marker per acknowledged target so deletions in concurrent tabs cannot overwrite each other.
const prefix = 'nostr-buzz:deleted-social-event:';
const keyFor = (event: { pubkey: string; id: string }) => event.pubkey + ':' + event.id;
const listeners = new Set<() => void>();
let known: ReadonlySet<string> | undefined;

export function localDeletions(): ReadonlySet<string> {
  if (!known) {
    const stored = new Set<string>();
    try {
      for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) stored.add(key.slice(prefix.length));
    } catch { /* Storage may be disabled. */ }
    known = stored;
  }
  return known;
}

function notify() {
  for (const listener of listeners) listener();
}

if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (event.key !== null && !event.key.startsWith(prefix)) return;
  known = undefined;
  notify();
});

export function subscribeLocalDeletions(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function rememberDeleted(events: ReadonlyArray<{ pubkey: string; id: string }>) {
  const next = new Set(localDeletions());
  for (const event of events) {
    const key = keyFor(event);
    next.add(key);
    try { localStorage.setItem(prefix + key, '1'); } catch { /* Retain the in-memory marker. */ }
  }
  known = next;
  notify();
}
