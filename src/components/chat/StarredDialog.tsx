import { Star } from 'lucide-react';

import { MessageSearchResults } from '@/components/chat/MessageSearchResults';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useDM } from '@/hooks/useDM';

/** Every starred message; tap one to open its chat at that message. */
export function StarredDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { starred } = useDM();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] gap-0 overflow-hidden p-0 sm:max-w-md">
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle>Starred messages</DialogTitle>
          <DialogDescription>Saved on this device.</DialogDescription>
        </DialogHeader>
        <DialogBody className="max-h-[65dvh] p-2 scrollbar-thin">
          {starred.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-muted-foreground">
              <Star className="mx-auto mb-3 size-8 opacity-40" aria-hidden="true" />
              Long-press a message and tap Star to keep it here.
            </div>
          ) : (
            <MessageSearchResults hits={starred} title={null} onSelect={() => onOpenChange(false)} />
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
