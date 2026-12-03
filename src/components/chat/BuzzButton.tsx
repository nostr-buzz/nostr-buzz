import { useEffect, useState } from 'react';

import { BeeMark } from '@/components/brand/Brand';
import { HapticPress } from '@/components/HapticPress';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
const COOLDOWN_MS = 8000;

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
}

/** Sends a BUZZ!!! that shakes the other person's app. Has a short cooldown. */
export function BuzzButton({ conversationId, variant = 'pill', className, onBuzzed }: BuzzButtonProps) {
  const { sendBuzz, canEncrypt, canSendBasic, usesBasicSecurity } = useDM();
  const canSend = usesBasicSecurity(conversationId) ? canSendBasic : canEncrypt;
  const { toast } = useToast();
  const [coolingDown, setCoolingDown] = useState(() => remainingCooldown(conversationId) > 0);

  useEffect(() => {
    if (!coolingDown) return;
    const timer = window.setTimeout(() => setCoolingDown(false), remainingCooldown(conversationId));
    return () => window.clearTimeout(timer);
  }, [coolingDown, conversationId]);

  const disabled = coolingDown || !canSend;

  const handleClick = () => {
    if (disabled) return;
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

  const elapsed = COOLDOWN_MS - remainingCooldown(conversationId);
  const ring = coolingDown && (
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

  const label = coolingDown ? t('Wait a moment') : t('Send a BUZZ');

  if (variant === 'large') {
    return (
      <HapticPress
        onPress={handleClick}
        disabled={disabled}
        aria-label={label}
        className={cn(
          'group relative inline-flex h-12 cursor-pointer items-center justify-center gap-2 overflow-hidden rounded-xl bg-primary px-6 font-display text-base font-bold text-primary-foreground transition-all select-none hover:bg-primary/90 active:scale-[0.98] focus-visible:ring-4 focus-visible:ring-ring/40 focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
          className,
        )}
      >
        <BeeMark className="size-7 transition-transform group-hover:rotate-12 group-active:scale-90" />
        {coolingDown ? t('Buzzed!') : 'BUZZ!'}
      </HapticPress>
    );
  }

  if (variant === 'tile') {
    return (
      <HapticPress
        onPress={handleClick}
        disabled={disabled}
        aria-label={label}
        className={cn(
          'group relative flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border bg-card px-2 py-2.5 text-xs font-semibold transition-colors select-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
          className,
        )}
      >
        <BeeMark className="size-6 transition-transform group-hover:rotate-12 group-active:scale-90" />
        {coolingDown ? t('Buzzed') : 'BUZZ'}
      </HapticPress>
    );
  }

  const button = (
    <HapticPress
      onPress={handleClick}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'group relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full font-display font-bold transition-all select-none focus-visible:ring-4 focus-visible:ring-ring/40 focus-visible:outline-none aria-disabled:cursor-not-allowed',
        variant === 'icon'
          ? 'size-10 hover:bg-accent'
          : 'h-10 gap-1.5 bg-primary pe-4 ps-2 text-sm text-primary-foreground hover:bg-primary/90 active:scale-95',
        coolingDown && variant !== 'icon' && 'opacity-70',
        className,
      )}
    >
      {variant === 'icon' && ring}
      <BeeMark
        className={cn(
          'size-7 transition-[transform,opacity] group-hover:rotate-12 group-active:scale-90',
          coolingDown ? 'scale-90 opacity-45' : 'motion-safe:group-hover:bee-wiggle',
        )}
      />
      {variant === 'pill' && <span>{coolingDown ? t('Buzzed') : t('Buzz')}</span>}
    </HapticPress>
  );

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{canSend ? label : t('Encryption not supported')}</TooltipContent>
    </Tooltip>
  );
}
