import { Suspense } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { readInvite, type Invite } from '@/lib/buzz-connect/signaling';
import { hapticTick } from '@/lib/haptics';
import { t } from '@/lib/i18n';
import { lazy } from '@/lib/lazy';

const QrScanner = lazy(() => import('@/components/QrScanner').then((module) => ({ default: module.QrScanner })));

/** The camera, for the pairing code on the other device. */
export function ScanPairingDialog({ open, onOpenChange, onInvite }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInvite: (invite: Invite) => void;
}) {
  const onText = (text: string) => {
    const invite = readInvite(text, window.location.origin);
    if (!invite) {
      return /(?:^|#)bc1\./.test(text.trim())
        ? t('This code expired. Make a new one on the other device.')
        : t('Not a Buzz Connect code.');
    }
    hapticTick();
    onInvite(invite);
    return undefined;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent flush showCloseButton={false} className="flex h-[min(40rem,calc(100dvh-1rem))] flex-col gap-0 overflow-hidden sm:max-w-md">
        <DialogHeader className="shrink-0 px-4 pt-4 pb-3 text-start">
          <div className="flex items-center gap-2">
            <DialogClose asChild>
              <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label={t('Back')}><ArrowLeft /></Button>
            </DialogClose>
            <DialogTitle>{t('Scan code')}</DialogTitle>
          </div>
          <DialogDescription className="[@media(max-height:32rem)]:sr-only">
            {t('Point your camera at the code on the other device.')}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <Suspense fallback={<div className="grid min-h-0 flex-1 place-items-center bg-black"><Loader2 className="size-8 animate-spin text-amber-400" aria-label={t('Starting camera')} /></div>}>
            <QrScanner onText={onText} />
          </Suspense>
        )}
      </DialogContent>
    </Dialog>
  );
}
