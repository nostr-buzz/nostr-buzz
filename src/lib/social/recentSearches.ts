/**
 * The last searches an account ran in Explore, newest first. Kept on this device only, under the
 * account's own key: nothing is stored while signed out.
 */
const key = (owner: string) => `nostr-buzz:recent-searches:${owner}`;
const HEX64 = /^[0-9a-f]{64}$/;
export const MAX_RECENT_SEARCHES = 8;
const MAX_LENGTH = 160;

const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; list: readonly string[] }>();
const NONE: readonly string[] = [];

function parse(raw: string | null): readonly string[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(value)) return NONE;
    const list = value.filter((item): item is string => typeof item === 'string' && !!item.trim() && item.length <= MAX_LENGTH && !/nsec1/i.test(item));
    return list.slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return NONE;
  }
}

/** The same array until the stored list changes, so it can back `useSyncExternalStore`. */
export function readRecentSearches(owner: string | undefined): readonly string[] {
  if (!owner || !HEX64.test(owner)) return NONE;
  let raw: string | null;
  try {
    raw = localStorage.getItem(key(owner));
  } catch {
    return NONE;
  }
  const held = cache.get(owner);
  if (held && held.raw === raw) return held.list;
  const list = parse(raw);
  cache.set(owner, { raw, list });
  return list;
}

function write(owner: string, list: readonly string[]) {
  try {
    if (list.length) localStorage.setItem(key(owner), JSON.stringify(list));
    else localStorage.removeItem(key(owner));
  } catch {
    // Storage full or blocked: the search itself still runs.
  }
  for (const listener of listeners) listener();
}

/** Remember a search that was run. A private key is never kept. */
export function rememberSearch(owner: string | undefined, query: string) {
  const term = query.trim().slice(0, MAX_LENGTH);
  if (!owner || !HEX64.test(owner) || !term || /nsec1/i.test(term)) return;
  const same = term.toLowerCase();
  write(owner, [term, ...readRecentSearches(owner).filter(item => item.toLowerCase() !== same)].slice(0, MAX_RECENT_SEARCHES));
}

/** Forget one search, or all of them (`query` left out). */
export function forgetSearch(owner: string | undefined, query?: string) {
  if (!owner || !HEX64.test(owner)) return;
  write(owner, query === undefined ? [] : readRecentSearches(owner).filter(item => item !== query));
}

export function subscribeRecentSearches(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
