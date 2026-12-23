import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { articleRelayHints } from '@/lib/social/articles';
import { NOTE, REACTION, targetId } from '@/lib/social/notes';
import { queryRelays } from '@/lib/social/queryRelays';

const PAGE = 40;

interface LikesPage {
  /** The person's likes on this page, newest first. */
  likes: NostrEvent[];
  /** The liked posts that were found. */
  notes: NostrEvent[];
  /** Where the next (older) page starts; none after the last like. */
  next?: number;
}

/** A like: any reaction but a downvote, on a post (reactions that name another kind are left out). */
function isLike(event: NostrEvent, pubkey: string): boolean {
  if (event.kind !== REACTION || event.pubkey !== pubkey || event.content.trim() === '-') return false;
  const kind = event.tags.find(([name]) => name === 'k')?.[1];
  return kind === undefined || kind === String(NOTE);
}

/**
 * The posts someone liked, newest like first (like the Likes tab on X). Each page reads their
 * reactions, then loads the liked posts by id in one request. A like taken back, a deleted post,
 * blocked people and muted words are left out.
 */
export function useLikedPosts(pubkey: string, enabled = true) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays(pubkey === user?.pubkey);
  const query = useInfiniteQuery({
    queryKey: ['social', 'liked-posts', pubkey, relays],
    enabled,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }): Promise<LikesPage> => {
      const found = await queryRelays(nostr, relays, [{ kinds: [REACTION], authors: [pubkey], limit: PAGE, ...(until && { until }) }], signal);
      const newest = found.filter(event => event.kind === REACTION && event.pubkey === pubkey && (!until || event.created_at <= until))
        .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
      // Relays each answer with their own newest ones: stop where the shortest full answer ends, so none is skipped.
      const boundary = newest[PAGE - 1]?.created_at;
      const reactions = boundary === undefined ? newest : newest.filter(event => event.created_at >= boundary);
      const next = reactions.length ? reactions[reactions.length - 1].created_at - 1 : undefined;

      const likes = reactions.filter(event => isLike(event, pubkey) && targetId(event));
      const ids = [...new Set(likes.flatMap(event => targetId(event) ?? []))];
      if (!ids.length) return { likes: [], notes: [], next };
      const wanted = new Set(ids);
      const hints = likes.flatMap(event => event.tags.find(([name, value]) => name === 'e' && value === targetId(event))?.[2] ?? []);
      const sources = uniqueRelays([...relays, ...articleRelayHints(hints)]);
      const notes = await queryRelays(nostr, sources, [{ kinds: [NOTE], ids, limit: ids.length }], signal);
      return { likes, notes: notes.filter(event => event.kind === NOTE && wanted.has(event.id)), next };
    },
    getNextPageParam: last => last.next,
    staleTime: 60_000,
  });

  const pages = query.data?.pages;
  const allLikes = useMemo(() => {
    const byId = new Map<string, NostrEvent>();
    for (const page of pages ?? []) for (const event of page.likes) byId.set(event.id, event);
    return [...byId.values()].sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
  }, [pages]);
  // A like its author took back no longer counts.
  const likes = useUndeleted(allLikes, relays, enabled);
  const ordered = useMemo(() => {
    const notes = new Map<string, NostrEvent>();
    for (const page of pages ?? []) for (const event of page.notes) notes.set(event.id, event);
    const seen = new Set<string>();
    return likes.flatMap(like => {
      const id = targetId(like);
      const note = id && !seen.has(id) ? notes.get(id) : undefined;
      if (!id || !note) return [];
      seen.add(id);
      return [note];
    });
  }, [likes, pages]);
  const events = useVisible(useUndeleted(ordered, relays, enabled));
  return { ...query, events };
}
