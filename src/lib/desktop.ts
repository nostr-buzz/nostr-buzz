/**
 * The desktop app (Mac, Windows, Linux): nostr.buzz in its own window, and the computer's app
 * for nostr: links. It marks the page it shows with `window.nostrBuzzDesktop`.
 */

declare global {
  interface Window {
    nostrBuzzDesktop?: { readonly version: string };
  }
}

/** Where the desktop app is downloaded. */
export const DESKTOP_APP_URL = 'https://github.com/nostr-buzz/nostr-buzz-web/releases/latest';

/** True inside the desktop app. */
export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && window.nostrBuzzDesktop !== undefined;
}

/** True in a computer's browser, where the desktop app can be offered (not phones or tablets). */
export function canGetDesktopApp(): boolean {
  if (typeof navigator === 'undefined' || isDesktopApp()) return false;
  const touchMac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  return !touchMac && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}
