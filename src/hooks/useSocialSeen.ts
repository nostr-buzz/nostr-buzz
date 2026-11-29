import { useCallback, useSyncExternalStore } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useSocialNotifications } from '@/hooks/useSocial';

/**
 * When the user last opened Notifications (unix seconds), per account on this device.
 * One small store so the badge in the navigation clears the moment the page is opened.
 */
const listeners = new Set<() => void>();
const storageKey = (pubkey: string | undefined) => `nostr-buzz:social-seen:${pubkey ?? 'anon'}`;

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

function useLastSeen(): number {
  const { user } = useCurrentUser();
  const key = storageKey(user?.pubkey);
  return useSyncExternalStore(subscribe, () => read(key), () => 0);
}

export function useUnseenNotifications(): number {
  const { items } = useSocialNotifications();
  const lastSeen = useLastSeen();
  return items.filter((item) => item.event.created_at > lastSeen).length;
}

export function useMarkNotificationsSeen(): () => void {
  const { user } = useCurrentUser();
  const pubkey = user?.pubkey;
  return useCallback(() => {
    try {
      localStorage.setItem(storageKey(pubkey), String(Math.floor(Date.now() / 1000)));
    } catch {
      // Storage blocked: the badge just stays.
    }
    for (const listener of listeners) listener();
  }, [pubkey]);
}
