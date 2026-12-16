import type { NostrEvent } from '@nostrify/nostrify';
import { Loader2, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { boxOf, playEffect, warmEffects } from '@/components/buzz/effects/load';
import { ToastAction } from '@/components/ui/toast';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useQuickZap } from '@/hooks/useQuickZap';
import { useToast } from '@/hooks/useToast';
import { DailyLimitError } from '@/lib/wallet/paymentActivity';
import { hapticTick } from '@/lib/haptics';
import { locale, t, tf } from '@/lib/i18n';
import { hasZapSplits } from '@/lib/social/zapSplits';
import { cn } from '@/lib/utils';
import { zapPower, zapTier } from '@/lib/zapTiers';

/** How long a press must last to send a quick zap. */
const HOLD_MS = 550;

/**
 * A post's zap button. A tap opens the zap window; pressing and holding sends the quick zap
 * amount at once from the connected wallet (or opens the window with that amount, without one).
 * For an author who can't take zaps it stays muted but tappable, and a tap says why.
 */
export function ZapButton({ event, zappable, zapped, className, needLogin, onOpen }: {
  event: NostrEvent;
  /** Whether the author can take zaps; undefined (off) while their profile loads. */
  zappable: boolean | undefined;
  zapped: boolean;
  className: string;
  /** Asks the person to log in when they aren't; true then. */
  needLogin: () => boolean;
  /** Open the zap window, with `sats` chosen if given. */
  onOpen: (sats?: number) => void;
}) {
  const { settings } = useChatSettings();
  const quick = useQuickZap();
  const { toast } = useToast();
  const [phase, setPhase] = useState<'idle' | 'holding' | 'sending'>('idle');
  const [sent, setSent] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  /** The hold already did its thing: the click that ends it does nothing more. */
  const fired = useRef(false);
  const sats = settings.quickZapSats;
  const blocked = zappable === false;
  const holdable = settings.quickZap && zappable === true && !hasZapSplits(event);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const fire = async () => {
    fired.current = true;
    hapticTick();
    if (needLogin()) return;
    if (!quick.ready) {
      onOpen(sats);
      return;
    }
    setPhase('sending');
    try {
      const result = await quick.send(event, sats, zapTier(sats)?.message ?? '');
      if (result === 'paid') {
        setSent(true);
        playEffect('zap', { outgoing: true, start: performance.now(), shake: settings.buzzShake, power: zapPower(sats), anchor: boxOf(button.current) });
        toast({ title: tf('Zapped {sats} sats', { sats: sats.toLocaleString(locale()) }) });
      } else {
        toast({ title: t('Sending'), description: t('Check wallet history for confirmation before sending again.') });
      }
    } catch (error) {
      if (error instanceof DailyLimitError) {
        toast({ title: t('Daily automatic payment limit'), description: error.message });
        onOpen(sats);
        return;
      }
      toast({
        title: t('Could not zap'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
        action: <ToastAction altText={t('Open zap window')} onClick={() => onOpen(sats)}>{t('Open')}</ToastAction>,
      });
    } finally {
      setPhase('idle');
    }
  };

  const cancel = () => {
    window.clearTimeout(timer.current);
    setPhase((current) => current === 'holding' ? 'idle' : current);
  };

  return (
    <button
      ref={button}
      type="button"
      aria-label={t('Send a zap')}
      title={blocked ? t("Can't receive zaps") : holdable ? tf('Press and hold to zap {sats} sats', { sats: sats.toLocaleString(locale()) }) : undefined}
      // Muted but still focusable and tappable, so a tap can say why nothing opens.
      aria-disabled={blocked || undefined}
      disabled={zappable === undefined || phase === 'sending'}
      className={cn(className, 'select-none [-webkit-touch-callout:none]', (zapped || sent) && 'text-amber-600 dark:text-amber-400')}
      onPointerDown={(pointer) => {
        if (!holdable || phase !== 'idle' || pointer.button !== 0) return;
        fired.current = false;
        warmEffects();
        setPhase('holding');
        timer.current = window.setTimeout(() => {
          setPhase('idle');
          void fire();
        }, HOLD_MS);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onContextMenu={(menu) => holdable && menu.preventDefault()}
      onClick={() => {
        if (fired.current) {
          fired.current = false;
          return;
        }
        if (blocked) {
          toast({ title: t("Can't receive zaps") });
          return;
        }
        if (!needLogin()) onOpen();
      }}
    >
      {/* Fills around the bolt while it is held. */}
      <span aria-hidden="true" className={cn('zap-hold pointer-events-none absolute top-1/2 left-1/2 size-9 -translate-1/2 rounded-full', phase === 'holding' && 'zap-hold-on')} />
      {phase === 'sending'
        ? <Loader2 className="size-[18px] motion-safe:animate-spin" />
        : <Zap className={cn('size-[18px] transition-transform duration-500', (zapped || sent) && 'fill-current', phase === 'holding' && 'motion-safe:scale-125')} />}
    </button>
  );
}
