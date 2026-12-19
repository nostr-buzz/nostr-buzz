import { useCallback, useSyncExternalStore } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useReconcileSocialReactionReads } from '@/hooks/useReconcileSocialReactionReads';
import { useBlockedSet } from '@/hooks/useBlockList';
import { type SocialNotification, useNewFollowers, useSocialNotifications, useSocialRelays } from '@/hooks/useSocial';
import { recordVisibleEvents, useReactionReadIds } from '@/lib/push/reactionReads';
import { EXACT_READ_LIMIT } from '@/lib/push/store';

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

/** Tells whether a notification is still unread on this device. */
export function useIsUnseen(owner: string | undefined) {
  const readIds = useReactionReadIds(owner);
  const legacySeen = useLastSeen(legacySeenKey(owner));
  const nonReactionSeen = useLastSeen(nonReactionSeenKey(owner));
  return ({ type, event }: SocialNotification) => {
    const through = type === 'like' ? legacySeen : Math.max(legacySeen, nonReactionSeen);
    return event.created_at > through && ((type !== 'like' && type !== 'follow') || !readIds.has(event.id));
  };
}

export function useUnseenFollowIds(owner: string): string[] {
  const relays = useSocialRelays();
  const { data } = useNewFollowers(owner, relays);
  const blocked = useBlockedSet();
  const isUnseen = useIsUnseen(owner);
  return (data ?? []).filter(item => !blocked.has(item.actor) && isUnseen(item)).map(item => item.event.id);
}

export function useUnseenNotifications(): number {
  const { user } = useCurrentUser();
  const owner = user?.pubkey;
  const { items } = useSocialNotifications();
  const isUnseen = useIsUnseen(owner);
  const unseen = items.filter(isUnseen);
  useReconcileSocialReactionReads(owner, unseen);
  return unseen.length;
}

/**
 * "Mark all as read": everything up to now counts as seen, likes and follows too. Those not yet
 * scrolled to are also saved as exact reads, so the account's other devices and their shown
 * notifications catch up, as if each had been looked at.
 */
export function useMarkAllNotificationsRead(): { unread: number; markAllRead: () => Promise<void> } {
  const { user } = useCurrentUser();
  const owner = user?.pubkey;
  const { items } = useSocialNotifications();
  const isUnseen = useIsUnseen(owner);
  const unseen = items.filter(isUnseen);

  const markAllRead = async () => {
    const exact = unseen.filter(({ type }) => type === 'like' || type === 'follow').map(({ event }) => event.id);
    const now = String(Math.floor(Date.now() / 1000));
    try {
      localStorage.setItem(legacySeenKey(owner), now);
      localStorage.setItem(nonReactionSeenKey(owner), now);
    } catch {
      // Storage blocked: the badge just stays.
    }
    for (const listener of listeners) listener();
    if (owner && exact.length) {
      // Best effort: this device already counts them as read.
      await recordVisibleEvents(owner, exact.slice(0, EXACT_READ_LIMIT)).catch(() => {});
    }
  };

  return { unread: unseen.length, markAllRead };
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
