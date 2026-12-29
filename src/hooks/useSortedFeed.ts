import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useVisible } from '@/hooks/useSocial';
import { contentWarning, isReply, NOTE } from '@/lib/social/notes';

/** A relay that orders posts by the answers, likes and zaps they get, on request (NIP-50 search). */
const SORTING_RELAY = 'wss://relay.ditto.pub/';
const RELAYS = [SORTING_RELAY];

/** Posts everyone is reacting to: `hot` ones now, or `rising` ones that are just taking off. Best first. */
export function useSortedFeed(sort: 'hot' | 'rising') {
  const { nostr } = useNostr();
  const query = useQuery({
    queryKey: ['social', 'sorted-feed', sort],
    staleTime: 5 * 60_000,
    // One relay asked directly: its order is the answer, and merging would lose it.
    queryFn: ({ signal }) => nostr.relay(SORTING_RELAY)
      .query([{ kinds: [NOTE], search: `sort:${sort}`, limit: 60 }], { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) }),
  });
  const posts = useMemo(() => {
    const perAuthor = new Map<string, number>();
    return (query.data ?? []).filter((event) => {
      if (event.kind !== NOTE || isReply(event) || contentWarning(event) !== undefined) return false;
      const count = (perAuthor.get(event.pubkey) ?? 0) + 1;
      perAuthor.set(event.pubkey, count);
      return count <= 3;
    });
  }, [query.data]);
  const events = useVisible(useUndeleted(posts, RELAYS));
  return { ...query, events };
}
