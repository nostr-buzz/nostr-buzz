import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useVisible } from '@/hooks/useSocial';
import { loadStoredFeed, saveStoredFeed } from '@/lib/social/feedStore';
import { PICTURE, SHORT_VIDEO, VIDEO } from '@/lib/social/media';
import { contentWarning, isReply, NOTE } from '@/lib/social/notes';

/** A relay that orders posts by the answers, likes and zaps they get, on request (NIP-50 search). */
const SORTING_RELAY = 'wss://relay.ditto.pub/';
const RELAYS = [SORTING_RELAY];

/** Photos and videos never get as many answers as talk does, so they are asked for apart and mixed in. */
const PICTURES = [PICTURE, VIDEO, SHORT_VIDEO];
const PICTURE_EVERY = 6;
const FILTERS: Record<SortedFeed, NostrFilter[]> = {
  hot: [{ kinds: [NOTE], search: 'sort:hot', limit: 80 }, { kinds: PICTURES, search: 'sort:hot', limit: 15 }],
  rising: [{ kinds: [NOTE], search: 'sort:rising', limit: 60 }],
  photos: [{ kinds: [NOTE, PICTURE], search: 'media:true sort:hot', limit: 40 }],
};
export type SortedFeed = 'hot' | 'rising' | 'photos';

/** Posts everyone is reacting to: `hot` ones now, `rising` ones that are just taking off, or `photos`. Best first. */
export function useSortedFeed(sort: SortedFeed) {
  const { nostr } = useNostr();
  const query = useQuery<NostrEvent[]>({
    queryKey: ['social', 'sorted-feed', sort],
    staleTime: 5 * 60_000,
    // One relay asked directly: its order is the answer, and merging would lose it.
    queryFn: async ({ signal }) => {
      const [posts, pictures = []] = await Promise.all(FILTERS[sort].map((filter, index) => nostr.relay(SORTING_RELAY)
        .query([filter], { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) })
        .then((events) => events.filter((event) => filter.kinds!.includes(event.kind)))
        // The posts are the feed; without the pictures it is still whole.
        .catch((error: unknown) => { if (index) return []; throw error; })));
      return posts.flatMap((event, index) => {
        const picture = index % PICTURE_EVERY === PICTURE_EVERY - 1 ? pictures[(index + 1) / PICTURE_EVERY - 1] : undefined;
        return picture ? [event, picture] : [event];
      });
    },
    // The last visit's posts stand here until the relay has answered.
    placeholderData: () => {
      const stored = loadStoredFeed(sort);
      return stored.length ? stored : undefined;
    },
  });
  const { data, isPlaceholderData } = query;
  useEffect(() => { if (data?.length && !isPlaceholderData) saveStoredFeed(sort, data); }, [data, isPlaceholderData, sort]);
  const posts = useMemo(() => {
    const perAuthor = new Map<string, number>();
    return (query.data ?? []).filter((event) => {
      if (isReply(event) || contentWarning(event) !== undefined) return false;
      const count = (perAuthor.get(event.pubkey) ?? 0) + 1;
      perAuthor.set(event.pubkey, count);
      return count <= 3;
    });
  }, [query.data]);
  const events = useVisible(useUndeleted(posts, RELAYS));
  return { ...query, events };
}
