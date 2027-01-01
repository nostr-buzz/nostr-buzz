import type { QueryClient } from '@tanstack/react-query';
import { nip19 } from 'nostr-tools';
import { useMemo } from 'react';

import { type ContactProfile, useContactProfiles } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useDebounced, useProfileSearch } from '@/hooks/useProfileSearch';
import { cachedAuthor } from '@/lib/authorCache';
import { publicName, shortNpub } from '@/lib/format';
import type { Mention } from '@/lib/mentions';
import { nicknameOf } from '@/lib/nicknames';
import { foldText } from '@/lib/search';

/** How many people the list offers at once, as on X. */
export const MAX_MENTION_SUGGESTIONS = 6;

const WORD = /[\p{L}\p{N}_]/u;
const REFERENCE = /nostr:(?:npub1|nprofile1)[0-9a-z]+/gi;

/** What a person is called under their name: their NIP-05 address, or a short npub. */
export function mentionHandle(person: ContactProfile): string {
  const nip05 = person.metadata?.nip05?.trim();
  return nip05 ? nip05.replace(/^_@/, '') : shortNpub(person.pubkey);
}

/** How well a person fits what is typed: lower is better, Infinity is no match. */
function fit(person: ContactProfile, needle: string): number {
  const names = [nicknameOf(person.pubkey), person.metadata?.display_name, person.metadata?.name, person.metadata?.nip05]
    .flatMap(value => value?.trim() ? [foldText(value.trim())] : []);
  if (names.some(name => name.startsWith(needle))) return 0;
  if (names.some(name => name.split(/[\s._@-]+/).some(word => word.startsWith(needle)))) return 1;
  if (names.some(name => name.includes(needle))) return 2;
  return Infinity;
}

/**
 * People for the `@query` being typed in a post: those the user follows first, then the
 * profile search. `query` is undefined while no mention is being typed.
 */
export function useMentionSuggestions(query: string | undefined): ContactProfile[] {
  const { user } = useCurrentUser();
  const active = !!query;
  const follows = useFollows(active ? user?.pubkey : undefined).data;
  const known = useContactProfiles(active ? follows : undefined).data;
  const searchTerm = useDebounced(query ?? '', 250);
  // One letter matches half of Nostr: the search starts at two.
  const settled = active && searchTerm === query;
  const searched = useProfileSearch(searchTerm, settled && searchTerm.length >= 2).data;
  // Answers to what was typed a moment ago are not offered for what is typed now.
  const found = settled ? searched : undefined;

  return useMemo(() => {
    if (!query) return [];
    const needle = foldText(query);
    const followed = (known ?? [])
      .map(person => ({ person, score: fit(person, needle) }))
      .filter(item => Number.isFinite(item.score))
      .sort((a, b) => a.score - b.score)
      .slice(0, MAX_MENTION_SUGGESTIONS)
      .map(item => item.person);
    const seen = new Set(followed.map(person => person.pubkey));
    const others = (found ?? []).filter(person => !seen.has(person.pubkey));
    return [...followed, ...others].slice(0, MAX_MENTION_SUGGESTIONS);
  }, [query, known, found]);
}

/** The `@Name` a picked person is shown as while writing. A name someone else in the post has gets the npub added. */
export function mentionLabel(pubkey: string, name: string, taken: readonly Mention[]): string {
  const label = `@${name}`;
  return taken.some(mention => mention.label === label && mention.pubkey !== pubkey) ? `@${name} ${shortNpub(pubkey)}` : label;
}

/**
 * The text as it is published: each `@Name` label becomes its `nostr:npub…` reference (NIP-27).
 * A label only counts as a whole word, so "@Ali" never eats the start of "@Alice".
 */
export function encodePostMentions(text: string, mentions: readonly Mention[]): string {
  let out = text;
  for (const { label, pubkey } of [...mentions].sort((a, b) => b.label.length - a.label.length)) {
    if (!out.includes(label)) continue;
    const reference = `nostr:${nip19.npubEncode(pubkey)}`;
    let result = '';
    let from = 0;
    for (let at = out.indexOf(label); at !== -1; at = out.indexOf(label, from)) {
      const end = at + label.length;
      const before = at > 0 ? out[at - 1] : '';
      const after = out[end] ?? '';
      const whole = !WORD.test(before) && !WORD.test(after);
      result += out.slice(from, at) + (whole ? reference : label);
      from = end;
    }
    out = result + out.slice(from);
  }
  return out;
}

/** The other way, for a saved draft: references become `@Name` labels again, with who each one is. */
export function decodePostMentions(text: string, client: QueryClient): { text: string; mentions: Mention[] } {
  if (!text.includes('nostr:')) return { text, mentions: [] };
  const mentions: Mention[] = [];
  const shown = text.replace(REFERENCE, (token) => {
    let pubkey: string | undefined;
    try {
      const decoded = nip19.decode(token.slice('nostr:'.length));
      if (decoded.type === 'npub') pubkey = decoded.data;
      else if (decoded.type === 'nprofile') pubkey = decoded.data.pubkey;
    } catch {
      // Not a valid reference: left as written.
    }
    if (!pubkey) return token;
    const label = mentionLabel(pubkey, publicName(pubkey, cachedAuthor(client, pubkey)?.metadata), mentions);
    if (!mentions.some(mention => mention.label === label)) mentions.push({ label, pubkey });
    return label;
  });
  return { text: shown, mentions };
}
