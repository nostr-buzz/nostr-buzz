import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { acceptSocialEvent } from '@/hooks/useLiveSocialEvents';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { listScheduled, putScheduled, removeScheduled, scheduledOwners, subscribePostQueue } from '@/lib/social/postQueue';

/** Wait this long after a failed try before the next one. */
const RETRY_MS = 60_000;
/** Look again at least this often, in case a timer was paused (sleeping device). */
const IDLE_MS = 60_000;

/** Stop retrying a post this long after its time; the list then offers "Post now" or "Edit". */
const GIVE_UP_MS = 3 * 24 * 60 * 60_000;

/** When a post should next be tried, in milliseconds. */
const dueAt = (post: { event: { created_at: number }; failedAt?: number }) => {
  if (post.failedAt && post.failedAt - post.event.created_at * 1000 > GIVE_UP_MS) return Infinity;
  return Math.max(post.event.created_at * 1000, post.failedAt ? post.failedAt + RETRY_MS : 0);
};

/**
 * Sends scheduled posts when their time comes, for every account on this device. They were
 * signed when scheduled, so no signer is needed now. A post whose time passed while the app
 * was closed goes out as soon as it opens again.
 */
export function ScheduledPostsRunner() {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const me = useRef(user?.pubkey);
  const notify = useRef(toast);
  useEffect(() => {
    me.current = user?.pubkey;
    notify.current = toast;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let cancelled = false;

    const plan = () => {
      clearTimeout(timer);
      if (cancelled) return;
      let wait = IDLE_MS;
      for (const owner of scheduledOwners()) {
        for (const post of listScheduled(owner)) wait = Math.min(wait, Math.max(250, dueAt(post) - Date.now()));
      }
      timer = setTimeout(() => void run(), wait);
    };

    const run = async () => {
      if (running || cancelled) return;
      running = true;
      try {
        for (const owner of scheduledOwners()) {
          for (const post of listScheduled(owner)) {
            if (cancelled || dueAt(post) > Date.now() || !navigator.onLine) continue;
            try {
              await nostr.event(post.event, { signal: AbortSignal.timeout(10_000) });
              removeScheduled(owner, post.id);
              acceptSocialEvent(nostr, post.event);
              if (owner === me.current) {
                notify.current({ title: t('Scheduled post sent') });
                void queryClient.invalidateQueries({ queryKey: ['social', 'feed'] });
                void queryClient.invalidateQueries({ queryKey: ['social', 'profile-feed'] });
              }
            } catch (error) {
              putScheduled(owner, { ...post, failedAt: Date.now(), error: error instanceof Error ? error.message : String(error) });
            }
          }
        }
      } finally {
        running = false;
        plan();
      }
    };

    const wake = () => {
      if (document.visibilityState === 'visible') void run();
    };
    const unsubscribe = subscribePostQueue(plan);
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    void run();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [nostr, queryClient]);

  return null;
}
