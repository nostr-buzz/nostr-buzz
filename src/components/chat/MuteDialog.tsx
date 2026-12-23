import { BellOff } from 'lucide-react';

import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useDM } from '@/hooks/useDM';
import { t } from '@/lib/i18n';

/** How long a chat can be muted for. No `seconds`: until it is unmuted. */
const MUTE_OPTIONS: readonly { seconds?: number; label: string }[] = [
  { seconds: 60 * 60, label: '1 hour' },
  { seconds: 8 * 60 * 60, label: '8 hours' },
  { seconds: 2 * 24 * 60 * 60, label: '2 days' },
  { label: 'Forever' },
];

/** Choose how long a chat stays muted. Every place that offers Mute opens this one. */
export function MuteDialog({ conversationId, open, onOpenChange }: {
  conversationId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { muteChat } = useDM();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent flush className="gap-0 sm:max-w-xs" aria-describedby={undefined}>
        <DialogHeader className="px-6 pt-6 pb-3">
          <BellOff className="mb-2 size-8 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <DialogTitle>{t('Mute notifications')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="px-3 pb-3">
          {MUTE_OPTIONS.map((option) => (
            <button
              key={option.label}
              type="button"
              onClick={() => {
                muteChat(conversationId, option.seconds);
                onOpenChange(false);
              }}
              className="flex w-full items-center rounded-xl px-3 py-3 text-start font-medium transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {t(option.label)}
            </button>
          ))}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
