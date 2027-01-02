import type { NostrMetadata } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useNickname } from '@/hooks/useContactNote';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { askAuthor } from '@/lib/authorBatch';
import { importedPerson } from '@/lib/move/imported';
import { authorKey, type AuthorProfile, cachedAuthor, rememberAuthor, storedAuthor } from '@/lib/authorCache';

export function authorOptions(client: QueryClient, nostr: ReturnType<typeof useNostr>['nostr'], pubkey: string, relays: string[]) {
  return queryOptions({
    queryKey: authorKey(pubkey),
    // Someone of a chat brought from another app has no profile to look for.
    enabled: !!pubkey && importedPerson(pubkey) === undefined,
    initialData: () => storedAuthor(pubkey),
    initialDataUpdatedAt: 0,
    queryFn: async ({ signal }) => {
      const previous = cachedAuthor(client, pubkey);
      await askAuthor(nostr, relays, pubkey, previous && previous.event.created_at + 1, (event) => {
        // Also puts a newer version from a slower relay in place, after the first has been shown.
        rememberAuthor(client, pubkey, event);
      });
      signal.throwIfAborted();
      const latest = cachedAuthor(client, pubkey);
      if (!latest) throw new Error('No profile found');
      return latest;
    },
    refetchOnWindowFocus: true,
    staleTime: 5 * 60 * 1000,
    retry: 2,
  });
}

export function useAuthor(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const nickname = useNickname(pubkey);
  // Carried along, so whoever shows this name draws again when the user changes it.
  const select = useCallback((data: AuthorProfile): AuthorProfile => (nickname ? { ...data, metadata: { ...data.metadata, nickname } as NostrMetadata } : data), [nickname]);
  return useQuery({ ...authorOptions(useQueryClient(), nostr, pubkey ?? '', useDiscoveryRelays()), select });
}
