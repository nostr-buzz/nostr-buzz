import { useId, useState } from 'react';

import { AuthorName } from '@/components/chat/UserAvatar';
import {
  AlertDialog, AlertDialogAction, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { locale, t, tf } from '@/lib/i18n';

/**
 * The one question asked before deleting, for a single message or a picked set: it always leaves
 * this device, and leaves everyone's only when the box is ticked.
 */
export function DeleteMessagesDialog({ messages, conversation, forEveryone, onClose, onDeleted }: {
  messages: readonly ChatMessage[];
  conversation: Conversation;
  /** Whether these messages can be deleted for everyone at all: without it there is no box. */
  forEveryone: boolean;
  onClose(): void;
  onDeleted?(): void;
}) {
  const { deleteMessage, hideMessages } = useDM();
  const { toast } = useToast();
  const [everyone, setEveryone] = useState(false);
  const box = useId();
  const count = messages.length;
  const peer = !conversation.isGroup && !conversation.isSelf ? conversation.participants[0] : undefined;
  const [before, after] = t('Also delete for {name}').split('{name}');

  const remove = () => {
    if (forEveryone && everyone) {
      void Promise.allSettled(messages.map(message => deleteMessage(message))).then((results) => {
        const failed = results.find(result => result.status === 'rejected');
        if (failed) toast({ title: t('Delete failed'), description: failed.reason instanceof Error ? failed.reason.message : undefined, variant: 'destructive' });
      });
    } else {
      hideMessages(messages);
    }
    onDeleted?.();
  };

  return (
    <AlertDialog open onOpenChange={open => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{count === 1 ? t('Delete message?') : tf('Delete {n} messages?', { n: count.toLocaleString(locale()) })}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>
          {forEveryone ? (
            <label htmlFor={box} className="flex min-h-11 cursor-pointer items-center gap-3 text-start">
              <Checkbox id={box} checked={everyone} onCheckedChange={checked => setEveryone(checked === true)} className="size-5 rounded-md" />
              <span className="min-w-0">
                <span className="block truncate" dir="auto">
                  {peer ? <>{before}<AuthorName pubkey={peer} className="font-medium" />{after}</> : t('Delete for everyone')}
                </span>
                <AlertDialogDescription asChild><span className="block">{t('Some apps may still show it.')}</span></AlertDialogDescription>
              </span>
            </label>
          ) : (
            <AlertDialogDescription>{t('Only on this device. Others still see it.')}</AlertDialogDescription>
          )}
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={remove}>{t('Delete')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
