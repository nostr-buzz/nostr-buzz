import { ScheduleDialog } from '@/components/ScheduleDialog';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import { notificationPermission, requestNotificationPermission } from '@/lib/push/client';
import { cancelReminder, setReminder, useReminder } from '@/lib/reminders';
import { formatPostTime } from '@/lib/social/postQueue';

/** Longest reminder text kept with it. */
const MAX_BODY = 160;

/**
 * "Remind me" about a message or a post: pick a time, or move or remove the one already set.
 * Mount it only while open.
 */
export function RemindMeDialog({ owner, target, body, url, onClose }: {
  owner: string;
  /** The message or event id. */
  target: string;
  /** What the notification says, such as the message's text. */
  body: string;
  /** The app path the notification opens. */
  url: string;
  onClose: () => void;
}) {
  const existing = useReminder(owner, target);
  const { toast } = useToast();
  const text = body.replace(/\s+/g, ' ').trim();

  const remind = (at: number) => {
    // Asked during the tap, while the browser still counts it as the user's.
    if (notificationPermission() === 'default') void requestNotificationPermission();
    setReminder({ owner, target, at, title: t('Reminder'), body: text.length > MAX_BODY ? `${text.slice(0, MAX_BODY - 1)}…` : text, url }).then(
      (remote) => toast({
        title: tf('Reminder set for {when}', { when: formatPostTime(at) }),
        description: remote ? undefined : t('Keep nostr.buzz open, or it reminds you when you next open it.'),
      }),
      () => toast({ title: t('Could not set reminder'), variant: 'destructive' }),
    );
  };

  return (
    <ScheduleDialog title={t('Remind me')} description={t('Get a notification at this time.')}
      value={existing?.at} clearLabel={t('Remove reminder')}
      onOpenChange={(open) => !open && onClose()}
      onChange={(at) => {
        if (at !== undefined) remind(at);
        else if (existing) void cancelReminder(existing.id).then(() => toast({ title: t('Reminder removed') }));
      }} />
  );
}
