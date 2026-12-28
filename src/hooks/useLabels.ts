import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { acceptSocialEvent, useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useSocialRelays } from '@/hooks/useSocial';
import { LABEL, labelTags, labelTarget, type PostLabel, postLabels } from '@/lib/social/labels';
import { rememberDeleted } from '@/lib/social/localDeletions';

/**
 * Labels on a post (NIP-32): its author's own, and those the account and people it follows added.
 * Anyone can label anything, so strangers' labels are left out.
 */
export function usePostLabels(post: NostrEvent): PostLabel[] {
  const me = useCurrentUser().user?.pubkey;
  const follows = useFollows(me).data;
  const relays = useSocialRelays(true);
  const [name, target] = labelTarget(post);
  const live = useLiveSocialEvents(relays, me ? [{ kinds: [LABEL], ...(name === 'a' ? { '#a': [target] } : { '#e': [target] }), limit: 200 }] : [], 200);
  const kept = useUndeleted(live.events, relays);
  return useMemo(() => {
    const trusted = new Set([...(follows ?? []), ...(me ? [me] : []), post.pubkey]);
    return postLabels(post, kept.filter((event) => trusted.has(event.pubkey)), me);
  }, [post, kept, follows, me]);
}

/** Put a label on a post, or take the account's own back. */
export function useSetLabel() {
  const { nostr } = useNostr();
  const relays = useSocialRelays(true);
  const { mutateAsync: publish } = useNostrPublish();
  return useMutation({
    mutationFn: async (change: { post: NostrEvent; add: string } | { remove: NostrEvent }) => {
      if ('remove' in change) {
        await publish({ kind: 5, content: '', tags: [['e', change.remove.id], ['k', String(LABEL)]] });
        rememberDeleted([change.remove]);
        return;
      }
      acceptSocialEvent(nostr, await publish({ kind: LABEL, content: '', tags: labelTags(change.post, change.add, relays[0]) }));
    },
  });
}
