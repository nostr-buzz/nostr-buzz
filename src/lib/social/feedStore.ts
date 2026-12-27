import type { NostrEvent } from '@nostrify/nostrify';

/**
 * The top of each home feed as it was last seen, kept on the device. The app opens on these
 * posts at once and the relays' answer joins them, instead of a blank feed on every launch.
 */
const PREFIX = 'nostr-buzz:feed:';
const MAX_EVENTS = 40;
const MAX_BYTES = 200_000;
/** Posts older than this say little about the feed today: start empty instead. */
const MAX_AGE = 7 * 24 * 60 * 60;

function isEvent(value: unknown): value is NostrEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  return typeof event.id === 'string' && typeof event.pubkey === 'string' && typeof event.sig === 'string'
    && typeof event.kind === 'number' && typeof event.created_at === 'number' && typeof event.content === 'string'
    && Array.isArray(event.tags) && event.tags.every(tag => Array.isArray(tag) && tag.every(item => typeof item === 'string'));
}

export function loadStoredFeed(name: string, now = Math.floor(Date.now() / 1000)): NostrEvent[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PREFIX + name) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    const events = parsed.filter(isEvent);
    return events.some(event => event.created_at > now - MAX_AGE) ? events : [];
  } catch {
    return [];
  }
}

export function saveStoredFeed(name: string, events: readonly NostrEvent[]): void {
  try {
    let kept = events.slice(0, MAX_EVENTS).map(({ id, pubkey, sig, kind, created_at, content, tags }) => ({ id, pubkey, sig, kind, created_at, content, tags }));
    let encoded = JSON.stringify(kept);
    // A few very long posts: keep fewer, never a cut one.
    while (encoded.length > MAX_BYTES && kept.length > 1) {
      kept = kept.slice(0, Math.ceil(kept.length / 2));
      encoded = JSON.stringify(kept);
    }
    if (encoded.length > MAX_BYTES) return;
    localStorage.setItem(PREFIX + name, encoded);
  } catch {
    // Storage is full or switched off: the feed loads from the relays as before.
  }
}

/**
 * The stored posts that still belong under what the relays just sent. They do when the fresh
 * posts reach back to them. After a long time away they don't: the posts in between are
 * missing, so the stored ones step aside. Relays that sent nothing leave them as they are.
 */
export function storedTail(stored: readonly NostrEvent[], fresh: readonly NostrEvent[] | undefined): NostrEvent[] {
  if (!stored.length) return [];
  if (!fresh?.length) return [...stored];
  const oldest = Math.min(...fresh.map(event => event.created_at));
  if (oldest > Math.max(...stored.map(event => event.created_at))) return [];
  return stored.filter(event => event.created_at < oldest);
}
