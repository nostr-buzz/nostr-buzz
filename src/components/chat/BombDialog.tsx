import { Loader2, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';

import { EffectMark } from '@/components/buzz/EffectMark';
import { ZapDialog } from '@/components/social/ZapDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useBombUnlock, useSupporterBadge } from '@/hooks/useBomb';
import { useBuzz } from '@/hooks/useBuzz';
import { BOMB_PRICE_SATS } from '@/lib/bomb';
import type { ChatEffect } from '@/lib/dm/conversation';
import { t, tf } from '@/lib/i18n';
import { SUPPORT_ADDRESS, SUPPORT_RECIPIENT } from '@/lib/social/supporters';

interface BombDialogProps {
  /** The effect the user picked: shown, previewed and sent once unlocked. */
  effect: ChatEffect;
  /** Effects are unlocked and the user wants to send this one now. */
  onSend(): void;
  onClose(): void;
}

/** How long to keep asking for the badge after a payment before offering a manual check. */
const UNLOCK_WAIT_MS = 120_000;

/**
 * Unlocks every effect (bombs, fireworks, hearts, emoji rain) with a one-time 200 sat zap to
 * nostr.buzz. The server counts zaps made earlier, on any device, and signs a supporter badge once
 * they reach 200 sats: the badge is the unlock.
 */
export function BombDialog({ effect, onSend, onClose }: BombDialogProps) {
  const { triggerEffect } = useBuzz();
  const { unlocked } = useBombUnlock();
  const [zapping, setZapping] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'waiting' | 'late'>('idle');
  const waiting = phase === 'waiting' && !unlocked;
  const badge = useSupporterBadge({ enabled: !unlocked, poll: waiting });
  const sats = badge.data?.sats ?? 0;
  const missing = Math.max(1, BOMB_PRICE_SATS - sats);

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setPhase('late'), UNLOCK_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  if (zapping) {
    return (
      <ZapDialog
        pubkey={SUPPORT_RECIPIENT}
        publicLightningAddress={SUPPORT_ADDRESS}
        initialSats={missing}
        open
        onPaid={() => setPhase('waiting')}
        onOpenChange={(open) => {
          if (open) return;
          setZapping(false);
          // A payment the wallet could not confirm may still reach the server soon.
          if (!unlocked) void badge.refetch();
        }}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader className="items-center text-center sm:text-center">
          <EffectMark effect={effect} lit className="mb-2 size-24" />
          <DialogTitle className="font-display text-2xl">{unlocked ? t('Effects unlocked!') : t('Unlock effects')}</DialogTitle>
          <DialogDescription className="text-balance">
            {unlocked
              ? t('Thanks for supporting nostr.buzz.')
              : t('Bombs, fireworks, hearts and emoji rain on their screen. Zap nostr.buzz 200 sats once to unlock them all.')}
          </DialogDescription>
          {!unlocked && sats > 0 && !waiting && (
            <p className="text-sm font-medium text-orange-700 dark:text-orange-400">{tf('{sats} sats to go', { sats: missing })}</p>
          )}
          {!unlocked && (waiting || (phase === 'idle' && badge.isFetching)) && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
              {waiting ? t('Unlocking…') : t('Checking earlier zaps…')}
            </p>
          )}
          {!unlocked && phase === 'late' && (
            <p role="status" className="text-sm text-muted-foreground">{t('Your zap is on its way. Check again in a minute.')}</p>
          )}
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col">
          {unlocked ? (
            <Button className="h-11 w-full rounded-xl" onClick={onSend}>
              <EffectMark effect={effect} className="size-5" /> {t('Send it')}
            </Button>
          ) : phase === 'late' ? (
            <Button className="h-11 w-full rounded-xl" onClick={() => setPhase('waiting')}>
              {t('Check again')}
            </Button>
          ) : (
            <>
              <Button className="h-11 w-full rounded-xl" disabled={waiting} onClick={() => setZapping(true)}>
                <Zap /> {tf('Zap {sats} sats', { sats: missing })}
              </Button>
              <Button variant="ghost" className="h-11 w-full rounded-xl" onClick={() => triggerEffect(effect, {})}>
                {t('Preview on my screen')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
