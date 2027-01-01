import { useEffect, useEffectEvent } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import {
  listScheduledMessages,
  putScheduledMessage,
  removeScheduledMessage,
  type ScheduledMessage,
  subscribeScheduledMessages,
} from '@/lib/dm/scheduledMessages';
import { GENERAL } from '@/lib/groups/topics';
import { t } from '@/lib/i18n';

/** Wait this long after a failed try before the next one. */
const RETRY_MS = 60_000;
/** Look again at least this often, in case a timer was paused (sleeping device). */
const IDLE_MS = 60_000;

const dueAt = (item: ScheduledMessage) => Math.max(item.at, item.failedAt ? item.failedAt + RETRY_MS : 0);

/**
 * Sends the logged-in account's scheduled chat messages when their time comes. They are
 * encrypted now, so the signer must be at hand: a message whose time passed while the app was
 * closed goes out once it opens again. One tab sends at a time.
 */
export function ScheduledMessagesRunner() {
  const { user } = useCurrentUser();
  const owner = user?.pubkey;
  const { synced, sendText, getConversation } = useDM();
  const { toast } = useToast();

  const deliver = useEffectEvent((item: ScheduledMessage) => {
    const replyTo = item.replyId ? getConversation(item.conversationId).messages.find((message) => message.id === item.replyId) : undefined;
    return sendText(item.conversationId, item.content, { replyTo, quote: typeof item.quote === 'string' ? item.quote : undefined, subject: item.subject, topic: item.topic ?? GENERAL, emojis: item.emojis, silent: item.silent === true });
  });
  const announce = useEffectEvent(() => toast({ title: t('Scheduled message sent') }));

  useEffect(() => {
    // Replies are looked up in the chat, which is complete once the first sync ends.
    if (!owner || !synced) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let cancelled = false;

    const plan = () => {
      clearTimeout(timer);
      if (cancelled) return;
      let wait = IDLE_MS;
      for (const item of listScheduledMessages(owner)) wait = Math.min(wait, Math.max(250, dueAt(item) - Date.now()));
      timer = setTimeout(() => void run(), wait);
    };

    const pass = async () => {
      for (const item of listScheduledMessages(owner)) {
        if (cancelled) return;
        if (dueAt(item) > Date.now()) continue;
        // Sent, removed or moved meanwhile (here or in another tab).
        const current = listScheduledMessages(owner).find((other) => other.id === item.id);
        if (!current || dueAt(current) > Date.now()) continue;
        try {
          await deliver(current);
          removeScheduledMessage(owner, current.id);
          announce();
        } catch (error) {
          putScheduledMessage(owner, { ...current, failedAt: Date.now(), error: error instanceof Error ? error.message : String(error) });
        }
      }
    };

    const run = async () => {
      if (running || cancelled) return;
      running = true;
      try {
        const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
        if (locks) {
          await locks.request(`nostr-buzz:scheduled-messages:${owner}`, { ifAvailable: true }, async (lock) => {
            if (lock) await pass();
          });
        } else await pass();
      } catch {
        // The lock was refused: the next plan tries again.
      } finally {
        running = false;
        plan();
      }
    };

    const wake = () => {
      if (document.visibilityState === 'visible') void run();
    };
    const unsubscribe = subscribeScheduledMessages(plan);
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
  }, [owner, synced]);

  return null;
}
