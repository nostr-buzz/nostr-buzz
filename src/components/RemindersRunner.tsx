import { useEffect, useEffectEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/hooks/useToast';
import { lockedChatsOf } from '@/lib/chatLock';
import { opensOneOf } from '@/lib/dm/conversation';
import { t } from '@/lib/i18n';
import { notificationPermission, REMINDER_SHOWN_EVENT, showReminderNotification } from '@/lib/push/client';
import type { Reminder } from '@/lib/push/store';
import { listReminders, reloadReminders, subscribeReminders, takeReminder } from '@/lib/reminders';

/** Look again at least this often, in case a timer was paused (sleeping device). */
const IDLE_MS = 60_000;
/** A reminder the push server brings is shown here only if it has not come this long after its time. */
const REMOTE_GRACE_MS = 3 * 60_000;

const dueAt = (reminder: Reminder) => reminder.at + (reminder.remote ? REMOTE_GRACE_MS : 0);

/** With notifications off, a reminder waits until the app is looked at. */
const canShowNow = () => document.visibilityState === 'visible' || notificationPermission() === 'granted';

/**
 * Shows reminders whose time comes while the app is open: a toast on screen, or a system
 * notification when the app is in the background. One tab shows each.
 */
export function RemindersRunner() {
  const { toast } = useToast();
  const navigate = useNavigate();

  const show = useEffectEvent(async (due: Reminder) => {
    // About a locked chat: it says neither whose nor what.
    const reminder = opensOneOf(due.url, lockedChatsOf(due.owner), due.owner) ? { ...due, title: t('Reminder'), body: '' } : due;
    if (document.visibilityState === 'visible') {
      toast({
        title: reminder.title,
        description: reminder.body,
        action: <ToastAction altText={t('Open')} onClick={() => navigate(reminder.url)}>{t('Open')}</ToastAction>,
      });
      return;
    }
    await showReminderNotification(reminder);
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let cancelled = false;

    const plan = () => {
      clearTimeout(timer);
      if (cancelled) return;
      let wait = IDLE_MS;
      if (canShowNow()) {
        for (const reminder of listReminders()) wait = Math.min(wait, Math.max(250, dueAt(reminder) - Date.now()));
      }
      timer = setTimeout(() => void run(), wait);
    };

    const pass = async () => {
      await reloadReminders();
      for (const reminder of listReminders()) {
        if (cancelled || !canShowNow()) return;
        if (dueAt(reminder) > Date.now()) continue;
        const taken = await takeReminder(reminder.id);
        if (taken) await show(taken);
      }
    };

    const run = async () => {
      if (running || cancelled) return;
      running = true;
      try {
        const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
        if (locks) {
          await locks.request('nostr-buzz:reminders', { ifAvailable: true }, async (lock) => {
            if (lock) await pass();
          });
        } else await pass();
      } catch {
        // Storage or lock refused: the next plan tries again.
      } finally {
        running = false;
        plan();
      }
    };

    const wake = () => {
      if (document.visibilityState === 'visible') void run();
    };
    const shown = () => void reloadReminders();
    const unsubscribe = subscribeReminders(plan);
    window.addEventListener('online', wake);
    window.addEventListener(REMINDER_SHOWN_EVENT, shown);
    document.addEventListener('visibilitychange', wake);
    void run();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener('online', wake);
      window.removeEventListener(REMINDER_SHOWN_EVENT, shown);
      document.removeEventListener('visibilitychange', wake);
    };
  }, []);

  return null;
}
