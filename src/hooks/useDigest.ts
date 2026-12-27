import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useSocialRelays, useVisible } from '@/hooks/useSocial';
import { DIGEST_HOURS, pickDigest } from '@/lib/social/digest';
import { isReply, NOTE, REACTION, REPOST } from '@/lib/social/notes';
import { queryRelays } from '@/lib/social/queryRelays';
import { wasSeen } from '@/lib/social/seen';

const MAX_POSTS = 200;

/** The best posts of the last day from people the account follows, that it hasn't seen here. */
export function useDigest() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  const relays = useSocialRelays(true);
  const query = useQuery({
    queryKey: ['social', 'digest', user?.pubkey ?? '', follows.data?.length ?? 0, relays],
    enabled: !!user && !!follows.data?.length,
    // The list stays as it is while it is read: what was seen is judged when it is made.
    staleTime: 60 * 60_000,
    gcTime: 60 * 60_000,
    queryFn: async ({ signal }) => {
      const since = Math.floor(Date.now() / 1000) - DIGEST_HOURS * 3600;
      const following = new Set(follows.data);
      const notes = await queryRelays(nostr, relays, [{ kinds: [NOTE], authors: [...following], since, limit: 500 }], signal);
      const posts = notes.filter((note) => following.has(note.pubkey) && !isReply(note) && !wasSeen(note.id)).slice(0, MAX_POSTS);
      const ids = posts.map((post) => post.id);
      const chunks = Array.from({ length: Math.ceil(ids.length / 50) }, (_, index) => ids.slice(index * 50, index * 50 + 50));
      const activity = await Promise.all(chunks.map((chunk) =>
        queryRelays(nostr, relays, [{ kinds: [NOTE, REPOST, REACTION], '#e': chunk, limit: 1000 }], signal)));
      return pickDigest(posts, activity.flat());
    },
  });
  const events = useVisible(query.data);
  return { ...query, events, followsNobody: follows.isFetched && !follows.data?.length };
}
