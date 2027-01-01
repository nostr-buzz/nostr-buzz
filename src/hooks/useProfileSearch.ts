import { t } from '@/lib/i18n';
import type { NostrEvent, NostrFilter, NostrMetadata } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { nip19 } from 'nostr-tools';
import { useEffect, useMemo, useState } from 'react';

import { cachedAuthor, rememberAuthor } from '@/lib/authorCache';
import { foldText } from '@/lib/search';
import { useBlockedSet } from '@/hooks/useBlockList';
import type { ContactProfile } from '@/hooks/useContactProfiles';
import { useNicknames } from '@/hooks/useContactNote';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';

/** Relays that answer word searches (NIP-50). */
export const SEARCH_RELAYS = ['wss://relay.ditto.pub/', 'wss://search.nos.today/'];

export function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function publicKey(term: string) {
  if (/^[a-f0-9]{64}$/i.test(term)) return term.toLowerCase();
  if (/^(npub|nprofile)1/i.test(term)) {
    try {
      const id = nip19.decode(term);
      if (id.type === 'npub') return id.data;
      if (id.type === 'nprofile') return id.data.pubkey;
    } catch { /* A partial identifier can still be edited. */ }
  }
}

function relevance(metadata: NostrMetadata, term: string) {
  const names = [metadata.name, metadata.display_name, metadata.nip05]
    .flatMap(value => value ? [value.normalize('NFKC').toLowerCase()] : []);
  if (names.some(name => name === term)) return 0;
  if (names.some(name => name.startsWith(term))) return 1;
  if (term.split(/\s+/).every(word => names.some(name => name.includes(word)))) return 2;
  return Infinity;
}

/** Whether the words typed are, or begin, one of the user's own names for people. */
function beginsNickname(name: string, words: string) {
  const folded = foldText(name);
  return folded.startsWith(words) || folded.split(/\s+/).some(word => word.startsWith(words));
}

/**
 * Searches as the user types, so words that fit a nickname stay on the device. `everyone` is for
 * a search the user sent on purpose: that one always asks the search relays.
 */
export function useProfileSearch(input: string, enabled = true, everyone = false) {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const discovery = useDiscoveryRelays();
  const blocked = useBlockedSet();
  const term = input.trim().replace(/^@/, '').replace(/^nostr:/i, '').normalize('NFKC').slice(0, 160);
  const key = publicKey(term);
  const relays = key ? discovery : SEARCH_RELAYS;
  const needle = term.toLowerCase();
  const nicknames = useNicknames();
  const own = useMemo(() => {
    const words = foldText(term);
    return !everyone && !key && !!words && [...nicknames.values()].some(name => beginsNickname(name, words));
  }, [nicknames, term, everyone, key]);
  const query = useQuery({
    queryKey: ['nostr', 'profile-search', needle, relays],
    enabled: enabled && !own && !!term && !/nsec1/i.test(term),
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }): Promise<ContactProfile[]> => {
      const known = key ? cachedAuthor(queryClient, key) : undefined;
      const filter: NostrFilter = key ? { kinds: [0], authors: [key], limit: 1, ...(known && { since: known.event.created_at + 1 }) } : { kinds: [0], search: term, limit: 40 };
      const matches = new Map<string, NostrEvent>();
      if (known) matches.set(known.event.pubkey, known.event);
      const stop = new AbortController();
      const deadline = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(6500)]);
      let grace: ReturnType<typeof setTimeout> | undefined;
      let answered = false;
      // Keep partial matches even if a relay streams results without sending EOSE.
      try {
        await Promise.allSettled(relays.map(async relay => {
          for await (const message of nostr.relay(relay).req([filter], { signal: deadline })) {
            if (message[0] === 'EOSE') { answered = true; break; }
            if (message[0] !== 'EVENT') continue;
            const event = message[2];
            if (event.kind !== 0 || (key && event.pubkey !== key)) continue;
            const previous = matches.get(event.pubkey);
            if (!previous || event.created_at > previous.created_at || (event.created_at === previous.created_at && event.id < previous.id)) {
              matches.set(event.pubkey, event);
            }
            answered = true;
            grace ??= setTimeout(() => stop.abort(), 1200);
          }
        }));
      } finally {
        clearTimeout(grace);
        stop.abort();
      }
      signal.throwIfAborted();
      if (!answered && !known) throw new Error(t('Search relays are unavailable.'));
      const results: { profile: ContactProfile; score: number }[] = [];
      for (const found of matches.values()) {
        const known = rememberAuthor(queryClient, found.pubkey, found);
        if (!known) continue;
        const { metadata, event } = known;
        const score = key ? 0 : relevance(metadata, needle);
        if (!Number.isFinite(score)) continue;
        results.push({ profile: { pubkey: event.pubkey, metadata, emojiTags: event.tags }, score });
      }
      return results.sort((a, b) => a.score - b.score).map(r => r.profile);
    },
  });
  // The user's own names for people are known here only.
  const named = useMemo(() => {
    const words = foldText(term);
    if (!enabled || !words || key) return [];
    return [...nicknames].filter(([, name]) => foldText(name).includes(words)).map(([pubkey]): ContactProfile => {
      const author = cachedAuthor(queryClient, pubkey);
      return { pubkey, metadata: author?.metadata, emojiTags: author?.event.tags };
    });
  }, [nicknames, term, enabled, key, queryClient]);
  const found = query.data?.filter(person => !named.some(({ pubkey }) => pubkey === person.pubkey));
  return { ...query, data: found || named.length ? [...named, ...found ?? []].filter(person => !blocked.has(person.pubkey)) : undefined };
}
