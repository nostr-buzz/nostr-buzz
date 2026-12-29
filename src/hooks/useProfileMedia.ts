import { useNostr } from '@nostrify/react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { GLOBAL_RELAYS, useEarlyPosts, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { mediaTiles } from '@/lib/social/mediaTiles';
import { MEDIA_POSTS, NOTE } from '@/lib/social/notes';
import { queryRelays } from '@/lib/social/queryRelays';

/** A relay that can pick out the posts with photos and videos (its `media:true` search). */
const MEDIA_RELAY = 'wss://relay.ditto.pub/';
const PAGE = 40;

/** Someone's photos and videos, newest first. Asked for by themselves, so a page of plain posts never hides them. */
export function useProfileMedia(pubkey: string, enabled = true) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const relays = useMemo(() => uniqueRelays([...social, ...GLOBAL_RELAYS]), [social]);
  const { early, onEvents } = useEarlyPosts(pubkey);
  const query = useInfiniteQuery({
    queryKey: ['social', 'profile-media', pubkey, relays],
    enabled,
    staleTime: 5 * 60_000,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }) => {
      const page = { authors: [pubkey], limit: PAGE, ...(until ? { until } : {}) };
      const [notes, posts] = await Promise.all([
        nostr.relay(MEDIA_RELAY).query([{ ...page, kinds: [NOTE], search: 'media:true' }], { signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) })
          .then((events) => {
            if (!until && events.length) onEvents(events);
            return events;
          }).catch(() => []),
        queryRelays(nostr, relays, [{ ...page, kinds: [...MEDIA_POSTS] }], signal, { max: 4000, onEvents: until ? undefined : onEvents }),
      ]);
      return [...new Map([...notes, ...posts].filter((event) => event.pubkey === pubkey).map((event) => [event.id, event])).values()]
        .sort((a, b) => b.created_at - a.created_at);
    },
    getNextPageParam: (last) => last.length >= PAGE ? last[last.length - 1].created_at - 1 : undefined,
  });
  const found = useMemo(() => [...new Map((query.data?.pages.flat() ?? early.filter((event) => event.pubkey === pubkey)).map((event) => [event.id, event])).values()]
    .sort((a, b) => b.created_at - a.created_at), [query.data, early, pubkey]);
  const events = useVisible(useUndeleted(found, relays));
  const tiles = useMemo(() => mediaTiles(events), [events]);
  return { ...query, isLoading: query.isLoading && !tiles.length, events, tiles };
}
