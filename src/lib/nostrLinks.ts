/**
 * Nostr links from outside the app: `nostr:` and `web+nostr:` links clicked in other apps
 * (the app is their handler where the browser allows it), links shared to the app, and links
 * pasted into search. Each opens the profile, post or article it names.
 */
import { nip19 } from 'nostr-tools';

import { parseScannedCode } from '@/lib/qr';

/** A private key (nsec) anywhere in the text. It is never opened or kept. */
const SECRET = /(?:^|[^a-z0-9])nsec1[02-9ac-hj-np-z]{20,}/i;
/** Punctuation that ends a sentence around a link, not part of it. */
const TRAILING = /[.,;:!?)\]}>'"»”’]+$/u;

export type LinkTarget = { path: string } | { secret: true } | undefined;

/** Where one link opens: a bare id, `nostr:` or `web+nostr:`, or a web link with an id in it (njump.me, other apps). */
function pathOf(link: string): string | undefined {
  const code = parseScannedCode(link);
  if (code.type === 'profile') return `/${nip19.npubEncode(code.pubkey)}`;
  if (code.type === 'route') return code.path;
  return undefined;
}

/** The first Nostr link in some text: a clicked link, or a shared post with a link in it. */
export function nostrLinkTarget(text: string): LinkTarget {
  const trimmed = text.trim().slice(0, 8192);
  if (!trimmed) return undefined;
  if (SECRET.test(trimmed)) return { secret: true };
  const whole = pathOf(trimmed);
  if (whole) return { path: whole };
  for (const word of trimmed.split(/\s+/).slice(0, 100)) {
    const path = pathOf(word.replace(TRAILING, ''));
    if (path) return { path };
  }
  return undefined;
}

/**
 * Whether this browser lets a website open links of its own kind. Desktop Chrome, Edge and
 * Firefox do; Safari and phones don't (there a link can be shared to the installed app instead).
 */
export function canRegisterNostrLinks(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.registerProtocolHandler === 'function'
    && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/**
 * Asks the browser to open Nostr links here. Browsers let websites take `web+nostr:` links;
 * plain `nostr:` is asked for too, for browsers that allow it. False when neither is allowed.
 */
export function registerNostrLinks(): boolean {
  if (!canRegisterNostrLinks()) return false;
  const handler = `${location.origin}/open?uri=%s`;
  let registered = false;
  for (const scheme of ['nostr', 'web+nostr']) {
    try {
      navigator.registerProtocolHandler(scheme, handler);
      registered = true;
    } catch {
      // Not a scheme this browser lets websites handle.
    }
  }
  return registered;
}
