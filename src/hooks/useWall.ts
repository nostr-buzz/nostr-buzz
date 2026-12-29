import { useMemo } from 'react';

import { useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { COMMENT, wallAddress } from '@/lib/social/notes';

/** What people wrote on someone's profile (NIP-22 comments on it), newest first. */
export function useWall(pubkey: string, enabled = true) {
  const social = useSocialRelays(true);
  // Other apps with walls keep them here too.
  const relays = useMemo(() => uniqueRelays([...social, 'wss://relay.ditto.pub/']), [social]);
  const address = wallAddress(pubkey);
  const live = useLiveSocialEvents(relays, enabled ? [{ kinds: [COMMENT], '#A': [address], limit: 100 }] : [], 300);
  // Answers to a post on the wall belong under that post.
  const posts = useMemo(() => live.events.filter((event) => event.kind === COMMENT
    && event.tags.some(([name, value]) => name === 'A' && value === address)
    && !event.tags.some(([name]) => name === 'e')), [live.events, address]);
  const events = useVisible(useUndeleted(posts, relays, enabled));
  return { events, isLoading: live.isLoading };
}
