/**
 * Links to other sites. Inside our own apps (Android, iPhone, desktop) a new window has nowhere to
 * open, so the page asks to go there itself: the app catches that, stays where it is, and hands the
 * address to the browser.
 */
import { isDesktopApp } from '@/lib/desktop';
import { hasNativePush } from '@/lib/push/native';

/** In one of our apps, not in a browser. */
export const inAppWindow = (): boolean => isDesktopApp() || hasNativePush();

/** Opens a page in the browser: a new tab, or from our apps the phone's or computer's browser. */
export function openOutside(url: string): void {
  if (!inAppWindow()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  // The page isn't really left: whoever would ask "Leave this page?" stays quiet for this once.
  const hush = (event: Event) => event.stopImmediatePropagation();
  window.addEventListener('beforeunload', hush, true);
  window.setTimeout(() => window.removeEventListener('beforeunload', hush, true), 1000);
  window.location.assign(url);
}

/** Pages of nostr.buzz itself need no question. */
const isOurs = ({ hostname, origin }: URL) =>
  origin === window.location.origin || hostname === 'nostr.buzz' || hostname.endsWith('.nostr.buzz');

/** What a click on this link should do, if it leads to another site in a new window. */
export function outsideUrl(link: Element): { url: string; ours: boolean } | undefined {
  if (link.getAttribute('target') !== '_blank' || link.hasAttribute('download') || link.hasAttribute('data-confirmed')) return undefined;
  try {
    const url = new URL(link.getAttribute('href') ?? '', window.location.href);
    return url.protocol === 'https:' || url.protocol === 'http:' ? { url: url.href, ours: isOurs(url) } : undefined;
  } catch {
    return undefined;
  }
}
