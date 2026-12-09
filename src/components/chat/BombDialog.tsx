import { Bomb, Loader2, Zap } from 'lucide-react';
import { useState } from 'react';

import { BombMark } from '@/components/buzz/BombMark';
import { ZapDialog } from '@/components/social/ZapDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useBombUnlock, usePastSupport } from '@/hooks/useBomb';
import { useBuzz } from '@/hooks/useBuzz';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { addSupport, BOMB_PRICE_SATS } from '@/lib/bomb';
import { t, tf } from '@/lib/i18n';
import { SUPPORT_ADDRESS, SUPPORT_RECIPIENT } from '@/lib/social/supporters';

interface BombDialogProps {
  /** Bombs are unlocked and the user wants to drop one now. */
  onDrop(): void;
  onClose(): void;
}

/**
 * Unlocks bombs with a one-time 200 sat zap to nostr.buzz. Zaps made earlier, on any device,
 * count: they are looked up while the dialog is open.
 */
export function BombDialog({ onDrop, onClose }: BombDialogProps) {
  const { user } = useCurrentUser();
  const { triggerBomb } = useBuzz();
  const { sats, unlocked } = useBombUnlock();
  const past = usePastSupport(!unlocked);
  const [zapping, setZapping] = useState(false);
  const missing = Math.max(1, BOMB_PRICE_SATS - sats);

  if (zapping) {
    return (
      <ZapDialog
        pubkey={SUPPORT_RECIPIENT}
        publicLightningAddress={SUPPORT_ADDRESS}
        initialSats={missing}
        open
        onPaid={(paid) => {
          if (user) addSupport(user.pubkey, paid);
        }}
        onOpenChange={(open) => {
          if (open) return;
          setZapping(false);
          // A payment the wallet could not confirm may show up as a receipt soon.
          if (!unlocked) void past.refetch();
        }}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader className="items-center text-center sm:text-center">
          <BombMark lit className="mb-2 size-24" />
          <DialogTitle className="font-display text-2xl">{unlocked ? t('Bombs unlocked!') : t('Unlock bombs')}</DialogTitle>
          <DialogDescription className="text-balance">
            {unlocked
              ? t('Thanks for supporting nostr.buzz.')
              : t('A bomb explodes on their screen with a boom. Zap nostr.buzz 200 sats once to unlock it.')}
          </DialogDescription>
          {!unlocked && sats > 0 && (
            <p className="text-sm font-medium text-orange-700 dark:text-orange-400">{tf('{sats} sats to go', { sats: missing })}</p>
          )}
          {!unlocked && past.isFetching && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" /> {t('Checking earlier zaps…')}
            </p>
          )}
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col">
          {unlocked ? (
            <Button className="h-11 w-full rounded-xl" onClick={onDrop}>
              <Bomb /> {t('Drop the bomb')}
            </Button>
          ) : (
            <>
              <Button className="h-11 w-full rounded-xl" onClick={() => setZapping(true)}>
                <Zap /> {tf('Zap {sats} sats', { sats: missing })}
              </Button>
              <Button variant="ghost" className="h-11 w-full rounded-xl" onClick={() => triggerBomb({})}>
                {t('Preview on my screen')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
