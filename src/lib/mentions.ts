import { nip19 } from 'nostr-tools';

/**
 * @mentions use NIP-27 references (`nostr:npub1…`) in the message text. The composer shows them
 * as `@Name` while typing and swaps in the reference when sending. No `p` tags are added:
 * in NIP-17 those decide who is in the room.
 */
export interface Mention {
  /** What the composer shows, e.g. "@Alice". */
  label: string;
  pubkey: string;
}

const REFERENCE = /nostr:(npub1|nprofile1)[0-9a-z]+/gi;

/** The `@query` being typed right before the caret, if any. */
export function activeMentionQuery(text: string, caret: number): { start: number; query: string } | undefined {
  const match = /(^|\s)@([^\s@]{0,32})$/u.exec(text.slice(0, caret));
  if (!match) return undefined;
  return { start: caret - match[2].length - 1, query: match[2] };
}

/** Replace `@Name` labels with `nostr:npub…` references (longest labels first, so "@Ali" can't eat "@Alice"). */
export function encodeMentions(text: string, mentions: Mention[]): string {
  let out = text;
  for (const mention of [...mentions].sort((a, b) => b.label.length - a.label.length)) {
    if (out.includes(mention.label)) out = out.split(mention.label).join(`nostr:${nip19.npubEncode(mention.pubkey)}`);
  }
  return out;
}

/** Pubkeys referenced in a message's text. */
export function mentionedPubkeys(content: string): string[] {
  const found = new Set<string>();
  for (const [token] of content.matchAll(REFERENCE)) {
    try {
      const decoded = nip19.decode(token.slice('nostr:'.length));
      if (decoded.type === 'npub') found.add(decoded.data);
      else if (decoded.type === 'nprofile') found.add(decoded.data.pubkey);
    } catch {
      // Not a valid reference.
    }
  }
  return [...found];
}

/** Plain text with each `nostr:npub…` reference shown as `@name` (for previews and notifications). */
export function readableMentions(text: string, nameOf: (pubkey: string) => string): string {
  if (!text.includes('nostr:')) return text;
  return text.replace(REFERENCE, (token) => {
    const [pubkey] = mentionedPubkeys(token);
    return pubkey ? `@${nameOf(pubkey)}` : token;
  });
}

/** Text split into plain pieces and mentioned pubkeys, for rendering names that load later. */
export function splitMentions(text: string): (string | { pubkey: string })[] {
  if (!text.includes('nostr:')) return [text];
  const parts: (string | { pubkey: string })[] = [];
  let last = 0;
  for (const match of text.matchAll(REFERENCE)) {
    const [pubkey] = mentionedPubkeys(match[0]);
    if (!pubkey) continue;
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push({ pubkey });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export function mentionsPubkey(content: string, pubkey: string): boolean {
  return content.includes('nostr:') && mentionedPubkeys(content).includes(pubkey);
}
