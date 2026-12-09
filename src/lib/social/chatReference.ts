import { nip19 } from 'nostr-tools';

import { ARTICLE_KIND, articleRelayHints, validArticleAuthor, validArticleIdentifier } from './articles';
import { LISTING } from './market';

type Target =
  | { type: 'post'; id: string; author?: string }
  | { type: 'article'; identifier: string; author: string }
  | { type: 'listing'; identifier: string; author: string };

export type ChatReference = Target & { uri: string; path: string; relays: string[] };

/** Only public notes, long-form articles and listings for sale belong in a shared post card. */
export function chatReference(raw: string): ChatReference | undefined {
  if (raw.length > 5000) return;
  let identifier: string;
  if (raw.startsWith('nostr:')) {
    identifier = raw.slice(6);
  } else {
    if (!/^https?:\/\//i.test(raw)) return;
    try {
      const url = new URL(raw);
      if (url.username || url.password || (url.origin !== 'https://nostr.buzz' && url.origin !== window.location.origin)) return;
      identifier = url.pathname.slice(1).replace(/\/$/, '');
    } catch { return; }
  }
  if (!/^(?:note|nevent|naddr)1[0-9a-z]+$/i.test(identifier)) return;
  try {
    const decoded = nip19.decode(identifier);
    const base = { uri: 'nostr:' + identifier, path: '/' + identifier };
    if (decoded.type === 'note') return { ...base, type: 'post', id: decoded.data, relays: [] };
    if (decoded.type === 'nevent') {
      const { id, author, kind, relays } = decoded.data;
      if (kind !== undefined && kind !== 1) return;
      return { ...base, type: 'post', id, author, relays: articleRelayHints(relays ?? []) };
    }
    if (decoded.type === 'naddr') {
      const { kind, pubkey, identifier: address, relays } = decoded.data;
      if ((kind !== ARTICLE_KIND && kind !== LISTING) || !validArticleAuthor(pubkey) || !validArticleIdentifier(address)) return;
      return { ...base, type: kind === LISTING ? 'listing' : 'article', author: pubkey, identifier: address, relays: articleRelayHints(relays ?? []) };
    }
  } catch { /* A mistyped identifier stays readable as ordinary text. */ }
}
