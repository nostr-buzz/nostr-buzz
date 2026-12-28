import { isDesktopApp } from '@/lib/desktop';

/** What this client calls itself in the NIP-89 `client` tag. */
export const CLIENT_NAME = 'nostr.buzz';

/** The name to sign events with: the site's host, or ours in the desktop app. None on localhost or a bare IP. */
function clientName(): string | undefined {
  if (typeof location === 'undefined') return undefined;
  // The desktop app serves its pages from localhost, yet it is this client all the same.
  if (isDesktopApp()) return CLIENT_NAME;
  const { hostname } = location;
  const isLocalhost = hostname === 'localhost' || hostname.endsWith('.localhost');
  const isIpAddress = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith('[');
  if (location.protocol !== 'https:' || isLocalhost || isIpAddress) return undefined;
  return hostname;
}

const HIDDEN = 'nostr-buzz:no-client-tag';

/** Whether posts and messages say which app made them. Kept on this device; on unless turned off. */
export function sharesClientTag(): boolean {
  try {
    return localStorage.getItem(HIDDEN) === null;
  } catch {
    return true;
  }
}

export function setSharesClientTag(share: boolean): void {
  try {
    if (share) localStorage.removeItem(HIDDEN);
    else localStorage.setItem(HIDDEN, '1');
  } catch { /* Storage may be disabled: the tag stays on. */ }
}

/** Adds the NIP-89 `client` tag on the real site and in the desktop app (not on localhost or a bare IP). */
export function withClientTag(tags: string[][]): string[][] {
  if (tags.some(([name]) => name === 'client')) return tags;
  const name = sharesClientTag() ? clientName() : undefined;
  return name ? [...tags, ['client', name]] : tags;
}

/**
 * True when an event says it was made with nostr.buzz. Anyone can write this tag, so it is
 * for display only, never a reason to trust the event.
 */
export function madeWithOurClient(tags: readonly string[][] | undefined): boolean {
  const value = tags?.find(([name]) => name === 'client')?.[1]?.toLowerCase();
  return value === CLIENT_NAME || !!value?.endsWith(`.${CLIENT_NAME}`);
}
