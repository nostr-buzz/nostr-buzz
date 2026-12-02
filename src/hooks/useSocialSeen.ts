import { useCallback, useSyncExternalStore } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useReconcileSocialReactionReads } from '@/hooks/useReconcileSocialReactionReads';
import { useSocialNotifications } from '@/hooks/useSocial';
import { useReactionReadIds } from '@/lib/push/reactionReads';

const listeners = new Set<() => void>();
// Older versions marked every notification through this timestamp. Keep that baseline intact.
const legacySeenKey = (owner: string | undefined) => `nostr-buzz:social-seen:${owner ?? 'anon'}`;
const nonReactionSeenKey = (owner: string | undefined) => `${legacySeenKey(owner)}:non-reactions`;

function read(key: string): number {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function useLastSeen(key: string): number {
  return useSyncExternalStore(subscribe, () => read(key), () => 0);
}

export function useUnseenNotifications(): number {
  const { user } = useCurrentUser();
  const owner = user?.pubkey;
  const { items } = useSocialNotifications();
  const readIds = useReactionReadIds(owner);
  const legacySeen = useLastSeen(legacySeenKey(owner));
  const nonReactionSeen = useLastSeen(nonReactionSeenKey(owner));
  const unseen = items.filter(({ type, event }) => type === 'like'
    ? event.created_at > legacySeen && !readIds.has(event.id)
    : event.created_at > Math.max(legacySeen, nonReactionSeen));
  useReconcileSocialReactionReads(owner, unseen);
  return unseen.length;
}

export function useMarkNotificationsSeen(): () => void {
  const { user } = useCurrentUser();
  const pubkey = user?.pubkey;
  return useCallback(() => {
    try {
      localStorage.setItem(nonReactionSeenKey(pubkey), String(Math.floor(Date.now() / 1000)));
    } catch {
      // Storage blocked: the badge just stays.
    }
    for (const listener of listeners) listener();
  }, [pubkey]);
}
