import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import type { SocialNotification } from '@/hooks/useSocial';
import { reconcileReactionReads } from '@/lib/push/reactionReads';
import { EXACT_READ_TTL } from '@/lib/push/store';

const REFRESH_MS = 30_000;

function subscribeAvailability(notify: () => void) {
  document.addEventListener('visibilitychange', notify);
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    document.removeEventListener('visibilitychange', notify);
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}

function canRefresh() {
  return document.visibilityState === 'visible' && navigator.onLine;
}

function recentReadIds(unseen: SocialNotification[]) {
  const now = Math.floor(Date.now() / 1000);
  const cutoff = now - EXACT_READ_TTL / 1000;
  return unseen.filter(({ type, event }) => (type === 'like' || type === 'follow') && event.created_at > cutoff && event.created_at <= now)
    .map(({ event }) => event.id);
}

export function useReconcileSocialReactionReads(owner: string | undefined, unseen: SocialNotification[]) {
  const available = useSyncExternalStore(subscribeAvailability, canRefresh, () => false);
  const activeOwner = available && owner && recentReadIds(unseen).length ? owner : null;
  useQuery({
    // Feed updates share the account's refresh window. Hiding the page releases its active query.
    queryKey: ['social', 'reconcile-reaction-reads', activeOwner],
    enabled: !!activeOwner,
    queryFn: async ({ signal }) => {
      if (activeOwner && canRefresh()) {
        try {
          await reconcileReactionReads(activeOwner, recentReadIds(unseen), signal);
        } catch {
          // The local badge stays authoritative until the next scheduled check succeeds.
          signal.throwIfAborted();
        }
      }
      return null;
    },
    refetchInterval: () => activeOwner && recentReadIds(unseen).length ? REFRESH_MS : false,
    refetchIntervalInBackground: false,
    staleTime: REFRESH_MS,
    gcTime: REFRESH_MS,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
