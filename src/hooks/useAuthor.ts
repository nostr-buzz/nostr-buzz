import { useNostr } from '@nostrify/react';
import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { authorKey, cachedAuthor, rememberAuthor, storedAuthor } from '@/lib/authorCache';

export function authorOptions(client: QueryClient, nostr: ReturnType<typeof useNostr>['nostr'], pubkey: string, relays: string[]) {
  return queryOptions({
    queryKey: authorKey(pubkey),
    enabled: !!pubkey,
    initialData: () => storedAuthor(pubkey),
    initialDataUpdatedAt: 0,
    queryFn: async ({ signal }) => {
      const previous = cachedAuthor(client, pubkey);
      const events = await nostr.query(
        [{ kinds: [0], authors: [pubkey], limit: 1, ...(previous && { since: previous.event.created_at + 1 }) }],
        { signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]), relays },
      );
      signal.throwIfAborted();
      for (const event of events) rememberAuthor(client, pubkey, event);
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
  return useQuery(authorOptions(useQueryClient(), nostr, pubkey ?? '', useDiscoveryRelays()));
}
