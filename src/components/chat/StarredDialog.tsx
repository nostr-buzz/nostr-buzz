import { Star } from 'lucide-react';

import { MessageSearchResults } from '@/components/chat/MessageSearchResults';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useDM } from '@/hooks/useDM';

import { t } from '@/lib/i18n';
/** Every starred message; tap one to open its chat at that message. */
export function StarredDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { starred } = useDM();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent flush className="max-h-[85dvh] gap-0 overflow-hidden sm:max-w-md">
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle>{t('Starred messages')}</DialogTitle>
          <DialogDescription>{t('Saved on this device.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="max-h-[65dvh] p-2">
          {starred.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-muted-foreground">
              <Star className="mx-auto mb-3 size-8 opacity-40" aria-hidden="true" />
              {t('Long-press a message and tap Star to keep it here.')}
            </div>
          ) : (
            <MessageSearchResults hits={starred} title={null} onSelect={() => onOpenChange(false)} />
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
