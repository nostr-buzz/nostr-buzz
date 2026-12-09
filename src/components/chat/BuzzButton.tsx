import { Plus, Reply } from 'lucide-react';
import { type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';

import { BeeMark } from '@/components/brand/Brand';
import { BombMark } from '@/components/buzz/BombMark';
import { EffectMark } from '@/components/buzz/EffectMark';
import { BombDialog } from '@/components/chat/BombDialog';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { HapticPress } from '@/components/HapticPress';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useBombUnlock, useSendEffect } from '@/hooks/useBomb';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { type ChatEffect, oneEmoji } from '@/lib/dm/conversation';
import type { ChatMessage } from '@/lib/dm/types';
import { hapticTick } from '@/lib/haptics';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
const COOLDOWN_MS = 8000;
/** Holding the button this long turns the bee into a bomb (and back). */
const HOLD_MS = 450;
/** A bomb that isn't dropped by then turns back into a bee, so a later tap is just a buzz. */
const ARMED_MS = 6000;

/** The effects offered above an armed button; the + picks any other emoji to rain. */
const TRAY: ChatEffect[] = [
  { name: 'bomb' },
  { name: 'fireworks' },
  { name: 'hearts' },
  { name: 'rain', emoji: '😂' },
  { name: 'rain', emoji: '🔥' },
  { name: 'rain', emoji: '🎉' },
];

function effectLabel(effect: ChatEffect): string {
  switch (effect.name) {
    case 'bomb':
      return t('Drop a bomb');
    case 'fireworks':
      return t('Send fireworks');
    case 'hearts':
      return t('Send hearts');
    default:
      return tf('Make it rain {emoji}', { emoji: effect.emoji ?? '' });
  }
}

/** When each chat was last buzzed, so the countdown survives leaving and reopening the chat. */
const buzzedAt = new Map<string, number>();

function remainingCooldown(conversationId: string): number {
  return Math.max(0, COOLDOWN_MS - (Date.now() - (buzzedAt.get(conversationId) ?? 0)));
}

interface BuzzButtonProps {
  conversationId: string;
  /** `icon`: round icon button · `pill`: compact labelled · `large`: full-width call to action · `tile`: icon over label */
  variant?: 'icon' | 'pill' | 'large' | 'tile';
  className?: string;
  onBuzzed?: () => void;
  /** The message being replied to: effects go out on it, and come out of it on both screens. */
  replyTo?: ChatMessage | null;
  /** An effect went out on `replyTo`, so the quote can close. */
  onReplySent?: () => void;
}

/**
 * Sends a BUZZ!!! that shakes the other person's app. Has a short cooldown.
 *
 * Hold it (or right click it, or press the menu key) and the bee becomes a bomb, with a tray of
 * other effects above it: the next tap drops the bomb, a tap in the tray sends that effect. While
 * effects are locked, either offers the one-time unlock. While replying, effects are sent on the
 * quoted message.
 */
export function BuzzButton({ conversationId, variant = 'pill', className, onBuzzed, replyTo, onReplySent }: BuzzButtonProps) {
  const { sendBuzz, canEncrypt, canSendBasic, usesBasicSecurity } = useDM();
  const canSend = usesBasicSecurity(conversationId) ? canSendBasic : canEncrypt;
  const { toast } = useToast();
  const { unlocked } = useBombUnlock();
  const sendEffect = useSendEffect();
  const [coolingDown, setCoolingDown] = useState(() => remainingCooldown(conversationId) > 0);
  const [armed, setArmed] = useState(false);
  const [charging, setCharging] = useState(false);
  /** The effect waiting for the unlock dialog. */
  const [unlocking, setUnlocking] = useState<ChatEffect | null>(null);
  /** The tray's emoji picker is open: the button stays armed meanwhile. */
  const [picking, setPicking] = useState(false);
  const [tip, setTip] = useState(false);
  const holdTimer = useRef<number | undefined>(undefined);
  const buttonRef = useRef<HTMLLabelElement>(null);
  /** Armed by a finger or mouse (the tray leaves focus on the button) or by the keyboard (focus moves into the tray). */
  const byPointer = useRef(true);
  /** The click that ends a hold is not a tap. */
  const swallowClick = useRef(false);
  const toggledAt = useRef(0);

  useEffect(() => {
    if (!coolingDown) return;
    const timer = window.setTimeout(() => setCoolingDown(false), remainingCooldown(conversationId));
    return () => window.clearTimeout(timer);
  }, [coolingDown, conversationId]);

  useEffect(() => {
    if (!armed || picking) return;
    const timer = window.setTimeout(() => setArmed(false), ARMED_MS);
    return () => window.clearTimeout(timer);
  }, [armed, picking]);

  // A bomb doesn't wait for the buzz cooldown.
  const disabled = !canSend || (coolingDown && !armed);

  const buzz = () => {
    if (coolingDown || !canSend) return;
    buzzedAt.set(conversationId, Date.now());
    setCoolingDown(true);
    onBuzzed?.();
    sendBuzz(conversationId).catch((error: unknown) => {
      toast({
        title: t('Buzz failed'),
        description: error instanceof Error ? error.message : t('Please try again.'),
        variant: 'destructive',
      });
    });
  };

  const toggleBomb = () => {
    toggledAt.current = Date.now();
    setCharging(false);
    setArmed((value) => !value);
    hapticTick();
  };

  const sendOn = (effect: ChatEffect) => {
    onBuzzed?.();
    if (sendEffect(conversationId, effect, replyTo ?? undefined) && replyTo) onReplySent?.();
  };

  const send = (effect: ChatEffect) => {
    setArmed(false);
    setPicking(false);
    if (!unlocked) {
      setUnlocking(effect);
      return;
    }
    sendOn(effect);
  };

  const press = () => {
    if (swallowClick.current) {
      swallowClick.current = false;
      return;
    }
    if (!armed) {
      buzz();
      return;
    }
    send({ name: 'bomb' });
  };

  const endHold = () => {
    window.clearTimeout(holdTimer.current);
    setCharging(false);
  };

  const holdProps = {
    onPointerDown: (event: PointerEvent<HTMLLabelElement>) => {
      swallowClick.current = false;
      byPointer.current = true;
      window.clearTimeout(holdTimer.current);
      if (!canSend || event.button !== 0) return;
      setCharging(true);
      holdTimer.current = window.setTimeout(() => {
        swallowClick.current = true;
        toggleBomb();
      }, HOLD_MS);
    },
    onPointerUp: endHold,
    onPointerLeave: endHold,
    onPointerCancel: endHold,
    // Right click, the keyboard's menu key and Android's own long press work like holding.
    onContextMenu: (event: MouseEvent<HTMLLabelElement>) => {
      event.preventDefault();
      if (!canSend || Date.now() - toggledAt.current < 1500) return;
      toggleBomb();
    },
    onKeyDown: (event: KeyboardEvent<HTMLLabelElement>) => {
      byPointer.current = false;
      if (event.key !== 'Escape' || !armed) return;
      event.preventDefault();
      setArmed(false);
    },
  };

  const elapsed = COOLDOWN_MS - remainingCooldown(conversationId);
  const ring = coolingDown && !armed && (
    <svg className="pointer-events-none absolute inset-0 size-full -rotate-90" viewBox="0 0 44 44" aria-hidden="true">
      <circle cx="22" cy="22" r="19.5" fill="none" stroke="currentColor" strokeWidth="3" className="text-stone-950/15" />
      <circle
        cx="22"
        cy="22"
        r="19.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={100}
        className="buzz-cooldown-ring text-stone-950"
        style={{ animationDuration: `${COOLDOWN_MS}ms`, animationDelay: `-${elapsed}ms` }}
      />
    </svg>
  );
  // Fills while the button is held, so people can see a hold does something.
  const chargeRing = charging && (
    <svg className="pointer-events-none absolute inset-0 size-full -rotate-90" viewBox="0 0 44 44" aria-hidden="true">
      <circle
        cx="22"
        cy="22"
        r="19.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinecap="round"
        pathLength={100}
        className="bomb-charge-ring text-orange-500"
        style={{ animationDuration: `${HOLD_MS - 120}ms` }}
      />
    </svg>
  );

  const label = armed ? t('Drop a bomb') : coolingDown ? t('Wait a moment') : t('Send a BUZZ');
  const bomb = (size: string) => (
    <BombMark key="bomb" lit className={cn(size, 'motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:spin-in-12 duration-300')} />
  );
  const unlockDialog = unlocking && (
    <BombDialog
      effect={unlocking}
      onClose={() => setUnlocking(null)}
      onSend={() => {
        setUnlocking(null);
        sendOn(unlocking);
      }}
    />
  );

  const tray = (
    <PopoverContent
      side="top"
      sideOffset={10}
      collisionPadding={8}
      aria-label={t('Effects')}
      className={cn('w-auto p-1 shadow-lg', replyTo ? 'rounded-3xl' : 'rounded-full')}
      onOpenAutoFocus={(event) => {
        if (byPointer.current) event.preventDefault();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (document.activeElement === document.body) buttonRef.current?.focus({ preventScroll: true });
      }}
      // The button itself drops the bomb, and the picker opens on top: neither closes the tray.
      onInteractOutside={(event) => {
        if (picking || (event.target instanceof Node && buttonRef.current?.contains(event.target))) event.preventDefault();
      }}
    >
      {replyTo && (
        <p className="flex items-center justify-center gap-1.5 px-3 pt-1.5 pb-0.5 text-xs font-medium text-muted-foreground">
          <Reply aria-hidden="true" className="size-3.5 shrink-0" />
          {t('On the quoted message')}
        </p>
      )}
      <div role="group" aria-label={t('Effects')} className="flex items-center gap-0.5">
        {TRAY.map((effect) => (
          <button
            key={effect.emoji ?? effect.name}
            type="button"
            aria-label={effectLabel(effect)}
            title={effectLabel(effect)}
            onClick={() => send(effect)}
            className="flex size-11 items-center justify-center rounded-full transition-transform hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-safe:hover:scale-110 motion-safe:active:scale-90"
          >
            <EffectMark effect={effect} className="size-7" />
          </button>
        ))}
        <EmojiPicker
          align="center"
          open={picking}
          onOpenChange={setPicking}
          onSelect={(emoji, custom) => {
            const rain = custom ? undefined : oneEmoji(emoji);
            if (rain) send({ name: 'rain', emoji: rain });
          }}
        >
          <button
            type="button"
            aria-label={t('Rain another emoji')}
            title={t('Rain another emoji')}
            className="flex size-11 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <Plus className="size-5" />
          </button>
        </EmojiPicker>
      </div>
    </PopoverContent>
  );

  /**
   * The armed button is the tray's anchor. `anchored` must reach the button's own element through
   * PopoverAnchor: a wrapper with no element of its own (like a Tooltip root) leaves the tray
   * with nothing to sit on, and it is placed off screen.
   */
  const withTray = (anchored: ReactNode) => (
    <>
      <Popover open={armed} onOpenChange={(open) => !open && setArmed(false)}>
        {anchored}
        {tray}
      </Popover>
      {unlockDialog}
    </>
  );
  const anchor = (element: ReactNode) => <PopoverAnchor asChild>{element}</PopoverAnchor>;

  if (variant === 'large') {
    return withTray(anchor(
      <HapticPress
        {...holdProps}
        ref={buttonRef}
        onPress={press}
        disabled={disabled}
        aria-label={label}
        className={cn(
          'group relative inline-flex h-12 cursor-pointer items-center justify-center gap-2 overflow-hidden rounded-xl bg-primary px-6 font-display text-base font-bold text-primary-foreground transition-all select-none [-webkit-touch-callout:none] hover:bg-primary/90 active:scale-[0.98] focus-visible:ring-4 focus-visible:ring-ring/40 focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
          charging && 'scale-[0.97]',
          className,
          armed && 'bg-stone-950 text-orange-400 ring-2 ring-orange-500/70 hover:bg-stone-900',
        )}
      >
        {armed ? bomb('size-7') : <BeeMark className="size-7 transition-transform group-hover:rotate-12 group-active:scale-90" />}
        {armed ? 'BOOM!' : coolingDown ? t('Buzzed!') : 'BUZZ!'}
      </HapticPress>,
    ));
  }

  if (variant === 'tile') {
    return withTray(anchor(
      <HapticPress
        {...holdProps}
        ref={buttonRef}
        onPress={press}
        disabled={disabled}
        aria-label={label}
        className={cn(
          'group relative flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border bg-card px-2 py-2.5 text-xs font-semibold transition-all select-none [-webkit-touch-callout:none] hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
          charging && 'scale-95',
          className,
          armed && 'border-orange-500/70 bg-orange-50 text-orange-800 hover:bg-orange-100 dark:bg-orange-500/15 dark:text-orange-300 dark:hover:bg-orange-500/20',
        )}
      >
        {armed ? bomb('size-6') : <BeeMark className="size-6 transition-transform group-hover:rotate-12 group-active:scale-90" />}
        {armed ? 'BOOM' : coolingDown ? t('Buzzed') : 'BUZZ'}
      </HapticPress>,
    ));
  }

  const button = (
    <HapticPress
      {...holdProps}
      ref={buttonRef}
      onPress={press}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'group relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full font-display font-bold transition-all select-none [-webkit-touch-callout:none] focus-visible:ring-4 focus-visible:ring-ring/40 focus-visible:outline-none aria-disabled:cursor-not-allowed',
        variant === 'icon'
          ? 'size-10 hover:bg-accent'
          : 'h-10 gap-1.5 bg-primary pe-4 ps-2 text-sm text-primary-foreground hover:bg-primary/90 active:scale-95',
        coolingDown && !armed && variant !== 'icon' && 'opacity-70',
        className,
        armed && 'bg-stone-950 text-orange-400 ring-2 ring-orange-500/70 hover:bg-stone-900',
      )}
    >
      {variant === 'icon' && (chargeRing || ring)}
      {armed ? bomb('size-7') : (
        <BeeMark
          className={cn(
            'size-7 transition-[transform,opacity] group-hover:rotate-12 group-active:scale-90',
            coolingDown ? 'scale-90 opacity-45' : 'motion-safe:group-hover:bee-wiggle',
          )}
        />
      )}
      {variant === 'pill' && <span>{armed ? t('Bomb') : coolingDown ? t('Buzzed') : t('Buzz')}</span>}
    </HapticPress>
  );

  // The tray says it all while armed, so the tooltip steps aside.
  return withTray(
    <Tooltip open={tip && !armed} onOpenChange={setTip}>
      <TooltipTrigger asChild>{anchor(button)}</TooltipTrigger>
      <TooltipContent>
        {!canSend ? t('Encryption not supported') : (
          <>
            {label}
            <span className="block opacity-75">{t('Hold for effects')}</span>
          </>
        )}
      </TooltipContent>
    </Tooltip>,
  );
}
