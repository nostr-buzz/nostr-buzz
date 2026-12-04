import { Check, Timer } from 'lucide-react';

import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { TIMER_OPTIONS } from '@/lib/dm/disappearing';
import type { Conversation } from '@/lib/dm/types';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
/** Choose how long new messages in a chat last. Everyone in the chat gets the same setting. */
export function DisappearingDialog({
  conversation,
  open,
  onOpenChange,
}: {
  conversation: Conversation;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { setDisappearing } = useDM();
  const { toast } = useToast();

  const choose = (seconds: number) => {
    onOpenChange(false);
    if (seconds === conversation.disappearAfter) return;
    setDisappearing(conversation.id, seconds).catch((error: unknown) =>
      toast({ title: t('Could not change it'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }),
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent flush className="gap-0 sm:max-w-sm">
        <DialogHeader className="px-6 pt-6 pb-3">
          <Timer className="mb-2 size-8 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <DialogTitle>{t('Disappearing messages')}</DialogTitle>
          <DialogDescription>{t('New messages are deleted after this time, for everyone in the chat.')}</DialogDescription>
        </DialogHeader>
        <DialogBody role="radiogroup" aria-label={t('Delete messages after')} className="px-3 pb-3">
          {TIMER_OPTIONS.map((option) => {
            const selected = option.seconds === conversation.disappearAfter;
            return (
              <button
                key={option.seconds}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => choose(option.seconds)}
                className={cn(
                  'flex w-full items-center justify-between rounded-xl px-3 py-3 text-start font-medium transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  selected && 'text-amber-700 dark:text-amber-400',
                )}
              >
                {t(option.label)}
                {selected && <Check className="size-5" aria-hidden="true" />}
              </button>
            );
          })}
        </DialogBody>
        <DialogFooter className="border-t px-6 py-3 text-xs text-muted-foreground">{t('Relays that support it delete them too. Copies can still be saved.')}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
