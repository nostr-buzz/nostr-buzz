import { Check, Copy, Forward, Trash2, X } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';

import { ForwardDialog } from '@/components/chat/ForwardDialog';
import { canForwardMessage, isSelectable, useMessageSelection } from '@/components/chat/selectionContext';
import {
  AlertDialog, AlertDialogAction, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { locale, t, tf } from '@/lib/i18n';
import { searchableText } from '@/lib/search';
import { cn } from '@/lib/utils';

/**
 * A row of the chat (one message, or an album). While messages are being picked, a tap anywhere
 * on it picks it: the row's own taps, swipes and menus rest until picking ends.
 */
export function SelectableRow({ messages, mine, children }: { messages: readonly ChatMessage[]; mine: boolean; children: ReactNode }) {
  const selection = useMessageSelection();
  const pick = selection?.active ? messages.filter(isSelectable) : [];
  const on = pick.length > 0 && pick.every(message => selection?.has(message.id));
  return (
    <div className={cn('relative', on && 'bg-primary/10')}>
      {children}
      {selection && pick.length > 0 && (
        <button type="button" role="checkbox" aria-checked={on} aria-label={t('Select message')} onClick={() => selection.toggle(pick)}
          className={cn('absolute inset-0 z-10 flex cursor-pointer items-center px-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:px-4', mine ? 'justify-start' : 'justify-end')}>
          <span aria-hidden="true" className={cn('grid size-6 place-items-center rounded-full border-2 shadow-sm', on ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/60 bg-background/80')}>
            {on && <Check className="size-4" />}
          </span>
        </button>
      )}
    </div>
  );
}

/** Takes the composer's place while messages are picked: how many, and what to do with them. */
export function SelectionBar({ conversation, messages, onClear }: { conversation: Conversation; messages: readonly ChatMessage[]; onClear(): void }) {
  const { deleteMessage, hideMessages, usesBasicSecurity } = useDM();
  const { toast } = useToast();
  const [forwarding, setForwarding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const count = messages.length;
  const text = messages.flatMap(message => searchableText(message) ?? []).join('\n\n');
  const canForward = messages.every(message => canForwardMessage(message, conversation));
  const basic = usesBasicSecurity(conversation.id);
  const moderator = !!conversation.group?.isAdmin && !conversation.group.removed;
  const mine = (message: ChatMessage) => !conversation.participants.includes(message.pubkey) || conversation.isSelf;
  const canDelete = !basic && messages.every(message => message.protocol === 'nip17' && (moderator || mine(message)));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClear]);

  const copy = () => {
    navigator.clipboard.writeText(text).then(
      () => { toast({ title: t('Copied') }); onClear(); },
      () => toast({ title: t('Could not copy'), variant: 'destructive' }),
    );
  };
  const remove = async () => {
    const results = await Promise.allSettled(messages.map(message => deleteMessage(message)));
    if (results.some(result => result.status === 'rejected')) toast({ title: t('Delete failed'), variant: 'destructive' });
    onClear();
  };

  const action = 'rounded-full pointer-coarse:size-11';
  return (
    <div role="toolbar" aria-label={t('Selected messages')} className="relative z-20 border-t bg-background/90 px-2 pt-2 pb-[max(0.5rem,var(--safe-bottom))] backdrop-blur-md md:px-4">
      <div className="mx-auto flex min-h-11 max-w-4xl items-center gap-1">
        <Button variant="ghost" size="icon" className={action} aria-label={t('Cancel')} title={t('Cancel')} onClick={onClear}><X /></Button>
        <p role="status" className="min-w-0 flex-1 truncate px-1 font-medium">
          {count === 1 ? t('1 message selected') : tf('{n} messages selected', { n: count.toLocaleString(locale()) })}
        </p>
        <Button variant="ghost" size="icon" className={action} aria-label={t('Copy')} title={t('Copy')} disabled={!text} onClick={copy}><Copy /></Button>
        <Button variant="ghost" size="icon" className={action} aria-label={t('Forward')} title={t('Forward')} disabled={!canForward} onClick={() => setForwarding(true)}><Forward /></Button>
        <Button variant="ghost" size="icon" className={cn(action, 'text-destructive hover:text-destructive')} aria-label={t('Delete')} title={t('Delete')}
          onClick={() => setConfirmDelete(true)}><Trash2 /></Button>
      </div>
      {forwarding && <ForwardDialog messages={messages} onClose={() => setForwarding(false)} onForwarded={onClear} />}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{count === 1 ? t('Delete message?') : tf('Delete {n} messages?', { n: count.toLocaleString(locale()) })}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>
              {canDelete ? t('For me: only on this device. For everyone: some apps may still show it.') : t('Only on this device. Others still see it.')}
            </AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction variant={canDelete ? 'outline' : 'destructive'} onClick={() => { hideMessages(messages); onClear(); }}>{t('Delete for me')}</AlertDialogAction>
            {canDelete && <AlertDialogAction variant="destructive" onClick={() => void remove()}>{t('Delete for everyone')}</AlertDialogAction>}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
