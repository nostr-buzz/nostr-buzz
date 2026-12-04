import { t } from '@/lib/i18n';
import type { NostrEvent, NostrFilter, NostrMetadata } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { nip19 } from 'nostr-tools';
import { useEffect, useState } from 'react';

import { useBlockedSet } from '@/hooks/useBlockList';
import { type ContactProfile, parseMetadata } from '@/hooks/useContactProfiles';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';

const searchRelays = ['wss://relay.ditto.pub/', 'wss://search.nos.today/'];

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

export function useProfileSearch(input: string, enabled = true) {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const discovery = useDiscoveryRelays();
  const blocked = useBlockedSet();
  const term = input.trim().replace(/^@/, '').replace(/^nostr:/i, '').normalize('NFKC').slice(0, 160);
  const key = publicKey(term);
  const relays = key ? discovery : searchRelays;
  const needle = term.toLowerCase();
  const query = useQuery({
    queryKey: ['nostr', 'profile-search', needle, relays],
    enabled: enabled && !!term && !/nsec1/i.test(term),
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }): Promise<ContactProfile[]> => {
      const filter: NostrFilter = key ? { kinds: [0], authors: [key], limit: 1 } : { kinds: [0], search: term, limit: 40 };
      const matches = new Map<string, NostrEvent>();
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
      if (!answered) throw new Error(t('Search relays are unavailable.'));
      const results: { profile: ContactProfile; score: number }[] = [];
      for (const found of matches.values()) {
        const cacheKey = ['nostr', 'author', found.pubkey];
        const cached = queryClient.getQueryData<{ event?: NostrEvent; metadata?: NostrMetadata }>(cacheKey);
        const event = cached?.event && (cached.event.created_at > found.created_at ||
          (cached.event.created_at === found.created_at && cached.event.id < found.id)) ? cached.event : found;
        const metadata = parseMetadata(event);
        if (!metadata) continue;
        const score = key ? 0 : relevance(metadata, needle);
        if (!Number.isFinite(score)) continue;
        if (cached?.event?.id !== event.id) queryClient.setQueryData(cacheKey, { event, metadata });
        results.push({ profile: { pubkey: event.pubkey, metadata, emojiTags: event.tags }, score });
      }
      return results.sort((a, b) => a.score - b.score).map(r => r.profile);
    },
  });
  return { ...query, data: query.data?.filter(person => !blocked.has(person.pubkey)) };
}
