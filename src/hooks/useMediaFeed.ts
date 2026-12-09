import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { acceptSocialEvent } from '@/hooks/useLiveSocialEvents';
import { GLOBAL_RELAYS, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { withClientTag } from '@/lib/clientTag';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { type MediaPost, parseMediaPost, PICTURE, VIDEO_KINDS } from '@/lib/social/media';
import { contentTags } from '@/lib/social/notes';
import { queryRelays } from '@/lib/social/queryRelays';

export type MediaTab = 'photos' | 'videos';
export type MediaScope = 'following' | 'everyone';

const PAGE = 60;
const AUTHOR_CHUNK = 500;

/** Global media comes from relays that keep spam out, and Primal's, where most photos are. */
const EVERYONE_RELAYS = uniqueRelays([...GLOBAL_RELAYS, 'wss://relay.primal.net/']);

function chunks<T>(list: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size));
}

/** Photo posts (NIP-68) or videos (NIP-71), newest first, from people followed or everyone. */
export function useMediaFeed(tab: MediaTab, scope: MediaScope) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const me = user?.pubkey;
  const following = scope === 'following' && !!me;
  const follows = useFollows(following ? me : undefined);
  const social = useSocialRelays();
  const relays = following ? social : EVERYONE_RELAYS;
  const authors = useMemo(() => following && follows.data && me ? [...new Set([...follows.data, me])] : undefined,
    [following, follows.data, me]);
  const kinds = tab === 'photos' ? [PICTURE] : VIDEO_KINDS;

  const query = useInfiniteQuery({
    queryKey: ['media', tab, following ? me : 'everyone', relays, authors?.length ?? 0],
    enabled: !following || !!authors,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const base: NostrFilter = { kinds, limit: PAGE, ...(pageParam ? { until: pageParam } : {}) };
      const filters = authors ? chunks(authors, AUTHOR_CHUNK).map((list) => ({ ...base, authors: list })) : [base];
      const events = (await queryRelays(nostr, relays, filters, signal, { grace: 1500, max: 8000 }))
        .filter((event) => kinds.includes(event.kind) && verifyEvent(event));
      const oldest = events.reduce((min, event) => Math.min(min, event.created_at), Infinity);
      return { events, next: events.length >= 10 && Number.isFinite(oldest) ? oldest - 1 : undefined };
    },
    getNextPageParam: (last) => last.next,
    staleTime: 60_000,
  });

  const all = useMemo(() => query.data?.pages.flatMap((page) => page.events), [query.data]);
  const visible = useVisible(all);
  const posts = useMemo((): MediaPost[] => {
    // An addressable video may arrive in several versions: the newest stands.
    const newest = new Map<string, NostrEvent>();
    for (const event of visible) {
      const d = event.kind >= 30000 ? event.tags.find(([name]) => name === 'd')?.[1] : undefined;
      const key = d !== undefined ? `${event.kind}:${event.pubkey}:${d}` : event.id;
      const known = newest.get(key);
      if (!known || event.created_at > known.created_at) newest.set(key, event);
    }
    return [...newest.values()].sort((a, b) => b.created_at - a.created_at).flatMap((event) => parseMediaPost(event) ?? []);
  }, [visible]);

  return { ...query, posts, relays, waitingForFollows: following && follows.isPending };
}

/** Publish a picture or video post: hashtags and mentions in its text are tagged too. */
export function usePostMedia() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, content, tags }: { kind: number; content: string; tags: string[][] }) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      const event = await user.signer.signEvent({
        kind, content, created_at: Math.floor(Date.now() / 1000),
        tags: withClientTag([...tags, ...contentTags(content)]),
      });
      await nostr.event(event, { signal: AbortSignal.timeout(8000) });
      acceptSocialEvent(nostr, event);
      void client.invalidateQueries({ queryKey: ['media'] });
      return event;
    },
  });
}

/** The newest version of an addressable video, from its author only. */
export function useAddressableVideo(kind: number, pubkey: string, identifier: string, hints: string[] = []) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const relays = useMemo(() => uniqueRelays([...hints, ...social]), [hints, social]);
  return useQuery({
    queryKey: ['media', 'address', kind, pubkey, identifier],
    queryFn: async ({ signal }) => {
      const events = await queryRelays(nostr, relays, [{ kinds: [kind], authors: [pubkey], '#d': [identifier], limit: 3 }], signal, { grace: 1200, max: 8000 });
      return events.filter((event) => event.pubkey === pubkey && verifyEvent(event)).sort((a, b) => b.created_at - a.created_at)[0] ?? null;
    },
    staleTime: 60_000,
  });
}
