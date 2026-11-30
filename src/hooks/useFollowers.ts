import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useInfiniteQuery } from '@tanstack/react-query';

import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { queryRelays } from '@/lib/social/queryRelays';

const PAGE_SIZE = 48;
type Cursor = { until: number; seen: string[] };

/** Discover incoming NIP-02 follows, then check for newer lists that dropped the person. */
export function useFollowers(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const relays = useDiscoveryRelays();
  return useInfiniteQuery({
    queryKey: ['nostr', 'followers', pubkey, relays],
    enabled: !!pubkey,
    staleTime: 5 * 60_000,
    initialPageParam: undefined as Cursor | undefined,
    queryFn: async ({ pageParam: cursor, signal }): Promise<{ pubkeys: string[]; next?: Cursor }> => {
      if (!pubkey) return { pubkeys: [] };
      const seen = new Set(cursor?.seen);
      const matches = await queryRelays(nostr, relays, [
        { kinds: [3], '#p': [pubkey], limit: PAGE_SIZE + seen.size, ...(cursor && { until: cursor.until }) },
      ], signal);
      const batch = matches.filter((event) => !seen.has(event.id))
        .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id)).slice(0, PAGE_SIZE);
      if (!batch.length) {
        // Some relays cap the requested limit. Continue below a saturated second.
        const next = cursor && seen.size && matches.length >= PAGE_SIZE ? { until: cursor.until - 1, seen: [] } : undefined;
        return { pubkeys: [], next };
      }
      const authors = [...new Set(batch.map((event) => event.pubkey))];
      const latest = new Map<string, NostrEvent>();
      const lists = await queryRelays(nostr, relays, [{ kinds: [3], authors, limit: authors.length }], signal);
      for (const event of [...batch, ...lists]) {
        const last = latest.get(event.pubkey);
        if (!last || event.created_at > last.created_at || (event.created_at === last.created_at && event.id < last.id)) {
          latest.set(event.pubkey, event);
        }
      }
      const until = batch[batch.length - 1].created_at;
      if (until !== cursor?.until) seen.clear();
      for (const event of batch) if (event.created_at === until) seen.add(event.id);
      return {
        pubkeys: authors.filter((author) => latest.get(author)?.tags.some(([tag, key]) => tag === 'p' && key === pubkey)),
        next: batch.length === PAGE_SIZE ? { until, seen: [...seen] } : undefined,
      };
    },
    getNextPageParam: (last) => last.next,
  });
}
