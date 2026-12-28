import { useEffect, useSyncExternalStore } from 'react';

import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useUnseenFollowIds } from '@/hooks/useSocialSeen';
import { advanceRead, covers, type ReadCursors } from '@/lib/dm/readCursor';
import type { ChatMessage } from '@/lib/dm/types';
import { recordVisibleEvents } from '@/lib/push/reactionReads';
import { followNotificationIds, type WorkerMessage } from '@/lib/push/store';

function subscribeForeground(notify: () => void) {
  document.addEventListener('visibilitychange', notify);
  window.addEventListener('focus', notify);
  window.addEventListener('blur', notify);
  return () => {
    document.removeEventListener('visibilitychange', notify);
    window.removeEventListener('focus', notify);
    window.removeEventListener('blur', notify);
  };
}

const isForeground = () => document.visibilityState === 'visible' && document.hasFocus();

/** Reviewing the inbox clears follow alerts. A previewed message request still needs a reply to accept it. */
export function useRequestNotifications(owner: string, open: boolean, requests: ChatMessage[]) {
  const foreground = useSyncExternalStore(subscribeForeground, isForeground, () => false);
  const reviewing = open && foreground;
  const [reviewed, setReviewed] = useLocalStorage<ReadCursors>(`nostr-buzz:request-previews:${owner}`, { read: {} });
  const follows = useUnseenFollowIds(owner);
  const followKey = follows.join(' ');

  useEffect(() => {
    if (!reviewing) return;
    const next = requests.reduce((cursors, m) => advanceRead(cursors, m.conversationId, m.created_at, [m.id]), reviewed);
    if (next !== reviewed) setReviewed(next);
  }, [reviewing, requests, reviewed, setReviewed]);

  useEffect(() => {
    if (reviewing && followKey) void recordVisibleEvents(owner, followKey.split(' ')).catch(() => {});
  }, [owner, reviewing, followKey]);

  useEffect(() => {
    if (!reviewing) return;
    const worker = navigator.serviceWorker;
    if (!worker) return;
    const onFollow = ({ data }: MessageEvent<WorkerMessage>) => {
      if (data?.type === 'follow-alert' && data.owner === owner && isForeground()) {
        void recordVisibleEvents(owner, [data.id]).catch(() => {});
      }
    };
    worker.addEventListener('message', onFollow);
    let active = true;
    void worker.getRegistration('/').then(async registration => {
      if (!registration) return;
      // A banner can predate this build or be present before the relay has returned its contact list.
      const ids: string[] = [];
      const notices = (await registration.getNotifications?.()) ?? [];
      if (!active || !isForeground()) return;
      for (const notice of notices) {
        const found = followNotificationIds(notice, owner);
        if (found.length) { notice.close(); ids.push(...found); }
      }
      await recordVisibleEvents(owner, ids);
    }).catch(() => {});
    return () => {
      active = false;
      worker.removeEventListener('message', onFollow);
    };
  }, [owner, reviewing]);

  return follows.length + requests.filter(m =>
    !covers(reviewed.read[m.conversationId] ?? 0, reviewed.readIds?.[m.conversationId], m.created_at, m.id),
  ).length;
}
