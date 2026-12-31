import type { NostrFilter, NostrMetadata } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useNicknames } from '@/hooks/useContactNote';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { authorKey, cachedAuthor, rememberAuthor } from '@/lib/authorCache';

export interface ContactProfile {
  pubkey: string;
  metadata?: NostrMetadata;
  emojiTags?: readonly string[][];
}

/** Load the requested profiles together and reuse the newest metadata in individual profiles. */
export function useContactProfiles(pubkeys: string[] | undefined) {
  const { nostr } = useNostr();
  const relays = useDiscoveryRelays();
  const client = useQueryClient();
  const keys = pubkeys ?? [];
  const contacts = (): ContactProfile[] => keys.map(pubkey => {
    const cached = cachedAuthor(client, pubkey);
    return { pubkey, metadata: cached?.metadata, emojiTags: cached?.event.tags };
  });

  const nicknames = useNicknames();
  // As in useAuthor: a changed nickname draws the names again.
  const select = useCallback((people: ContactProfile[]) => people.map((person): ContactProfile => {
    const nickname = nicknames.get(person.pubkey);
    return nickname ? { ...person, metadata: { ...person.metadata, nickname } as NostrMetadata } : person;
  }), [nicknames]);

  return useQuery<ContactProfile[]>({
    queryKey: ['nostr', 'contact-profiles', keys],
    enabled: keys.length > 0,
    refetchOnWindowFocus: true,
    staleTime: 10 * 60 * 1000,
    select,
    initialDataUpdatedAt: 0,
    initialData: () => {
      const known = contacts();
      return known.some(contact => contact.metadata) ? known : undefined;
    },
    queryFn: async ({ signal }) => {
      const groups = new Map<number | undefined, string[]>();
      for (const pubkey of new Set(keys)) {
        const cached = cachedAuthor(client, pubkey);
        if (cached && Date.now() - (client.getQueryState(authorKey(pubkey))?.dataUpdatedAt ?? 0) < 300_000) continue;
        const since = cached && cached.event.created_at + 1;
        const authors = groups.get(since) ?? [];
        authors.push(pubkey);
        groups.set(since, authors);
      }
      const filters: NostrFilter[] = [];
      for (const [since, authors] of groups) {
        for (let i = 0; i < authors.length; i += 150) {
          const chunk = authors.slice(i, i + 150);
          filters.push({ kinds: [0], authors: chunk, limit: chunk.length, since });
        }
      }
      // Keep REQ messages small even when every saved profile has a different timestamp.
      const wanted = new Set(keys);
      for (let i = 0; i < filters.length; i += 20) {
        const events = await nostr.query(filters.slice(i, i + 20), {
          signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), relays,
        });
        signal.throwIfAborted();
        for (const event of events) {
          if (wanted.has(event.pubkey)) rememberAuthor(client, event.pubkey, event);
        }
      }
      return contacts();
    },
  });
}
