import { BellOff, CalendarClock, Clock, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { PreviewText } from '@/components/chat/MentionSuggestions';
import { ScheduleDialog } from '@/components/ScheduleDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { emojiTagsForText } from '@/lib/customEmoji';
import { putScheduledMessage, removeScheduledMessage, type ScheduledMessage, useScheduledMessages } from '@/lib/dm/scheduledMessages';
import { t, tf } from '@/lib/i18n';
import { formatPostTime as when } from '@/lib/social/postQueue';

/** "2 scheduled messages" above a chat's box, opening the list. Nothing when there are none. */
export function ScheduledMessagesButton({ owner, conversationId }: { owner: string; conversationId: string }) {
  const items = useScheduledMessages(owner, conversationId);
  const [open, setOpen] = useState(false);
  // The last one sent or deleted closes the list, so the next one scheduled doesn't open it.
  if (open && !items.length) setOpen(false);
  if (!items.length) return null;
  const failed = items.some((item) => item.failedAt);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="mb-2 inline-flex min-h-9 items-center gap-2 rounded-full border bg-card px-3 text-sm font-medium shadow-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11">
        <CalendarClock className="size-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        {items.length === 1 ? t('1 scheduled message') : tf('{n} scheduled messages', { n: items.length })}
        {failed && <span className="size-2 rounded-full bg-destructive" role="img" aria-label={t('Not sent yet')} />}
      </button>
      {open && <ScheduledMessagesDialog owner={owner} items={items} onOpenChange={setOpen} />}
    </>
  );
}

function ScheduledMessagesDialog({ owner, items, onOpenChange }: {
  owner: string;
  items: ScheduledMessage[];
  onOpenChange: (open: boolean) => void;
}) {
  const [moving, setMoving] = useState<ScheduledMessage>();
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Scheduled messages')}</DialogTitle>
          <DialogDescription>{t('Keep nostr.buzz open, or it sends when you next open it.')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={item.id} className="rounded-xl border bg-card p-3">
                {item.replyId && typeof item.quote === 'string' && (
                  <p className="mb-1 line-clamp-2 border-s-2 border-primary ps-2 text-sm break-words text-muted-foreground" dir="auto">“{item.quote}”</p>
                )}
                <p className="line-clamp-4 text-sm break-words whitespace-pre-wrap" dir="auto">
                  <PreviewText text={item.content} tags={emojiTagsForText(item.content, item.emojis)} />
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="me-auto inline-flex items-center gap-1.5 text-sm text-muted-foreground tabular-nums">
                    <Clock className="size-3.5" aria-hidden="true" />
                    {when(item.at)}
                    {item.silent === true && <BellOff className="size-3.5" aria-label={t('Without sound')} />}
                    {item.failedAt && <span className="text-destructive" title={item.error}>{t('Not sent yet')}</span>}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" className="pointer-coarse:min-h-11"
                      onClick={() => putScheduledMessage(owner, { ...item, at: Date.now(), failedAt: undefined, error: undefined })}>
                      <Send />{t('Send now')}
                    </Button>
                    <Button variant="ghost" size="icon-sm" className="pointer-coarse:size-11" aria-label={t('Change time')} title={t('Change time')}
                      onClick={() => setMoving(item)}>
                      <CalendarClock />
                    </Button>
                    <Button variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive pointer-coarse:size-11"
                      aria-label={t('Delete')} title={t('Delete')} onClick={() => removeScheduledMessage(owner, item.id)}>
                      <Trash2 />
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </DialogBody>
      </DialogContent>
      {moving && (
        <ScheduleDialog title={t('Send later')} description={t('Keep nostr.buzz open, or it sends when you next open it.')}
          value={moving.at} clearable={false}
          onOpenChange={(open) => !open && setMoving(undefined)}
          onChange={(at) => {
            if (at !== undefined) putScheduledMessage(owner, { ...moving, at, failedAt: undefined, error: undefined });
          }} />
      )}
    </Dialog>
  );
}
