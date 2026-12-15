/**
 * Nostr links from outside the app: `web+nostr:` links clicked in other apps (the installed app
 * takes them; the desktop app takes plain `nostr:` links too), links shared to the app, and
 * links pasted into search. Each opens the profile, post or article it names.
 */
import { nip19 } from 'nostr-tools';

import { parseScannedCode } from '@/lib/qr';
import { isPublicHttpsUrl } from '@/lib/zap';

/** A private key (nsec) anywhere in the text. It is never opened or kept. */
const SECRET = /(?:^|[^a-z0-9])nsec1[02-9ac-hj-np-z]{20,}/i;
/** Punctuation that ends a sentence around a link, not part of it. */
const TRAILING = /[.,;:!?)\]}>'"»”’]+$/u;

export type LinkTarget = { path: string } | { secret: true } | undefined;

/** A njump profile name, including the domain-only shorthand for _@domain. */
export function normalizeNip05Link(value: string): string | undefined {
  const address = value.trim().toLowerCase();
  if (address.length > 320 || SECRET.test(address)) return;
  const match = /^(?:([a-z0-9._+-]+)@)?((?:[a-z0-9-]+\.)+[a-z0-9-]+)$/.exec(address);
  if (!match) return;
  const [, name = '_', domain] = match;
  if (domain.length > 253 || domain.split('.').some(label => label.length > 63 || label.startsWith('-') || label.endsWith('-'))) return;
  if (!isPublicHttpsUrl(`https://${domain}`) || /(?:^|\.)(?:lan|home\.arpa)$/.test(domain)) return;
  return `${name}@${domain}`;
}

/** Where one link opens: a bare id, `nostr:` or `web+nostr:`, or a web link with an id in it (njump.me, other apps). */
function pathOf(link: string): string | undefined {
  const alias = /^(?:https?:\/\/)?njump\.me\/([^/?#\s]+)\/?(?:[?#][^\s]*)?$/i.exec(link);
  if (alias) {
    try {
      const address = normalizeNip05Link(decodeURIComponent(alias[1]));
      if (address) return '/open?profile=' + encodeURIComponent(address);
    } catch { /* Invalid URL encoding. */ }
  }
  const code = parseScannedCode(/^njump\.me\//i.test(link) ? 'https://' + link : link);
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
