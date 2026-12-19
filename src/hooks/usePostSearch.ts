import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { SEARCH_RELAYS } from '@/hooks/useProfileSearch';
import { useVisible } from '@/hooks/useSocial';
import { NOTE } from '@/lib/social/notes';
import { queryRelays } from '@/lib/social/queryRelays';

const PAGE = 30;

/**
 * Posts that contain the words, from all of Nostr: asked of the search relays (NIP-50), newest
 * first, older ones a page at a time. Blocked people, muted words and spam are left out.
 */
export function usePostSearch(input: string) {
  const { nostr } = useNostr();
  const term = input.trim().normalize('NFKC').slice(0, 160);
  const query = useInfiniteQuery({
    queryKey: ['social', 'post-search', term.toLowerCase()],
    enabled: !!term && !/nsec1/i.test(term),
    staleTime: 60_000,
    retry: false,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }): Promise<NostrEvent[]> => {
      const found = await queryRelays(nostr, SEARCH_RELAYS, [{ kinds: [NOTE], search: term, limit: PAGE, ...(until && { until }) }], signal);
      return found.filter(event => event.kind === NOTE).sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
    },
    // The next page starts just before the oldest post of this one.
    getNextPageParam: last => last.length ? last[last.length - 1].created_at - 1 : undefined,
  });
  const merged = useMemo(() => {
    const byId = new Map<string, NostrEvent>();
    for (const page of query.data?.pages ?? []) for (const event of page) byId.set(event.id, event);
    return [...byId.values()].sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
  }, [query.data]);
  const events = useVisible(merged);
  return { ...query, events };
}
