import type { NostrEvent } from '@nostrify/nostrify';
import { PartyPopper, Target, Zap } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { JoinToastAction } from '@/components/auth/SignInHost';
import { boxOf, playEffect } from '@/components/buzz/effects/load';
import { UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { ZapDialog } from '@/components/social/ZapDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useGoalProgress } from '@/hooks/useGoals';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import { timeLeftLabel } from '@/lib/relativeTime';
import { GOAL_DAYS, GOAL_TARGETS, type GoalDraft, MAX_NEW_GOAL_SATS, goalClosed, parseGoal } from '@/lib/social/goals';
import { postRoute } from '@/lib/social/notes';
import { hasZapSplits } from '@/lib/social/zapSplits';
import { cn } from '@/lib/utils';
import { canZap } from '@/lib/zap';

/**
 * A zap goal (NIP-75): how much it has raised, who gave the most and how long is left, with a
 * button to zap it. Reaching the target while it is on screen sets off fireworks.
 * `post`: inside its own post, with its picture. `quote`: inside another post, the bar only.
 * `profile`: on its author's profile, with its title linking to it.
 */
export function GoalView({ event, live = false, variant = 'post' }: {
  event: NostrEvent;
  /** Ask relays for new zaps every few seconds (the goal's own page). */
  live?: boolean;
  variant?: 'post' | 'quote' | 'profile';
}) {
  const goal = useMemo(() => parseGoal(event), [event]);
  const progress = useGoalProgress(goal, live);
  const { user } = useCurrentUser();
  const author = useAuthor(goal?.pubkey);
  const { toast } = useToast();
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const [zapping, setZapping] = useState(false);
  const card = useRef<HTMLElement>(null);
  const titleId = useId();
  const reached = !!goal && !progress.loading && progress.raisedSats >= goal.targetSats;

  // Fireworks when it is reached while someone is looking, not for a goal reached long ago.
  const wasReached = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (!goal || progress.loading) return;
    const before = wasReached.current;
    wasReached.current = reached;
    if (before !== false || !reached) return;
    playEffect('fireworks', { outgoing: true, start: performance.now(), shake: false, anchor: boxOf(card.current) });
    toast({ title: t('Goal reached!'), description: goal.title.slice(0, 140) });
  }, [goal, progress.loading, reached, toast]);

  if (!goal) return null;
  const closed = goalClosed(goal, now);
  const ratio = progress.raisedSats / goal.targetSats;
  const number = new Intl.NumberFormat(locale());
  const percent = new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 });
  const left = goal.closedAt && !closed ? timeLeftLabel(goal.closedAt * 1000, now * 1000).label : '';
  const deadline = closed ? t('Ended') : left ? tf('{time} left', { time: left }) : '';
  const zappable = variant !== 'quote' && !closed && (canZap(author.data?.metadata) || hasZapSplits(event));
  const raised = tf('{raised} of {target} sats', { raised: number.format(progress.raisedSats), target: number.format(goal.targetSats) });

  return (
    <section ref={card} aria-labelledby={variant === 'profile' ? titleId : undefined} aria-label={variant === 'profile' ? undefined : t('Zap goal')}
      className={cn('overflow-hidden rounded-2xl bg-muted/60', variant === 'post' && 'mt-3', variant === 'quote' && 'mt-2 rounded-xl bg-muted/50')}>
      {variant === 'post' && goal.image && (
        <BlobImage src={goal.image} className="aspect-[2/1] w-full bg-muted" imgClassName="size-full object-cover" fallback={<span />} />
      )}
      <div className={cn('space-y-2.5', variant === 'quote' ? 'p-2.5' : 'p-3')}>
        {variant === 'profile' && (
          <div className="flex min-w-0 items-center gap-2">
            <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-lg bg-amber-400 text-stone-950">
              <Target className="size-4" />
            </span>
            <Link id={titleId} to={postRoute(event)} dir="auto" className="min-w-0 truncate rounded-sm font-semibold hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              {goal.title}
            </Link>
          </div>
        )}
        {variant === 'post' && goal.summary && <p dir="auto" className="text-sm break-words text-muted-foreground">{goal.summary}</p>}

        <div className="flex items-end justify-between gap-3">
          {progress.loading ? <Skeleton className="h-6 w-32" /> : (
            <p className="min-w-0 text-sm text-muted-foreground">
              <span className={cn('font-display font-bold text-foreground tabular-nums', variant === 'quote' ? 'text-lg' : 'text-2xl')}>{number.format(progress.raisedSats)}</span>
              {' '}{tf('of {target} sats', { target: number.format(goal.targetSats) })}
            </p>
          )}
          {reached ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-400 px-2.5 py-1 text-xs font-bold text-stone-950">
              <PartyPopper aria-hidden="true" className="size-3.5" />{t('Goal reached')}
            </span>
          ) : !progress.loading && <span className="shrink-0 text-sm font-semibold text-amber-700 tabular-nums dark:text-amber-400">{percent.format(ratio)}</span>}
        </div>

        <div role="progressbar" aria-label={t('Raised')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(ratio * 100))}
          aria-valuetext={raised} className="h-2.5 overflow-hidden rounded-full bg-amber-500/15">
          <div className={cn('goal-bar relative h-full overflow-hidden rounded-full bg-linear-to-r from-amber-400 to-orange-500 rtl:bg-linear-to-l', reached && 'goal-bar-full')}
            style={{ width: `${progress.loading ? 0 : Math.min(1, ratio) * 100}%` }}>
            <span aria-hidden="true" className="goal-bar-shine absolute inset-0" />
          </div>
        </div>

        <div className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground', zappable && 'min-h-9')}>
          {progress.top.length > 0 && (
            <span className="flex shrink-0 -space-x-1.5 rtl:space-x-reverse" aria-hidden="true">
              {progress.top.slice(0, 3).map(({ pubkey }) => <UserAvatar key={pubkey} pubkey={pubkey} className="size-6 ring-2 ring-background" />)}
            </span>
          )}
          {!progress.loading && (progress.supporters > 0 || zappable) && (
            <span className="tabular-nums">
              {progress.supporters === 0 ? t('Be the first to zap') : progress.supporters === 1 ? t('1 supporter') : tf('{n} supporters', { n: number.format(progress.supporters) })}
            </span>
          )}
          {deadline && (
            <>
              {!progress.loading && (progress.supporters > 0 || zappable) && <span aria-hidden="true">·</span>}
              <span>{deadline}</span>
            </>
          )}
          {zappable && (
            <Button type="button" size="sm" className="ms-auto h-9 rounded-full bg-amber-400 px-4 font-semibold text-stone-950 shadow-sm hover:bg-amber-300"
              onClick={() => user ? setZapping(true) : toast({ title: t('Join to zap this goal'), action: <JoinToastAction /> })}>
              <Zap className="fill-current" />{t('Zap')}
            </Button>
          )}
        </div>
      </div>
      {zapping && <ZapDialog pubkey={goal.pubkey} event={event} open onOpenChange={(open) => !open && setZapping(false)} />}
    </section>
  );
}

/** The goal part of a new post: how much it asks for and how long it stays open. */
export function GoalEditor({ value, onChange, onRemove, disabled }: {
  value: GoalDraft;
  onChange: (value: GoalDraft) => void;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const presets: readonly number[] = GOAL_TARGETS;
  const [custom, setCustom] = useState(presets.includes(value.sats) ? '' : String(value.sats));
  const number = new Intl.NumberFormat(locale());
  const short = new Intl.NumberFormat(locale(), { notation: 'compact' });
  const targetId = useId();
  const daysId = useId();
  const tooMuch = value.sats > MAX_NEW_GOAL_SATS;

  return (
    <section aria-label={t('Zap goal')} className="mt-2 space-y-3 rounded-xl border p-3">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <Target aria-hidden="true" className="size-4 text-amber-600 dark:text-amber-400" />{t('Zap goal')}
        </h3>
        <Button type="button" variant="ghost" size="sm" className="-me-1 rounded-full text-muted-foreground" onClick={onRemove} disabled={disabled}>
          {t('Remove goal')}
        </Button>
      </div>
      <div className="space-y-1.5">
        <p id={targetId} className="text-sm">{t('Target in sats')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup type="single" variant="outline" size="sm" value={!custom && presets.includes(value.sats) ? String(value.sats) : ''} disabled={disabled}
            onValueChange={(sats) => {
              if (!sats) return;
              setCustom('');
              onChange({ ...value, sats: Number(sats) });
            }} aria-labelledby={targetId}>
            {GOAL_TARGETS.map(sats => (
              <ToggleGroupItem key={sats} value={String(sats)} aria-label={number.format(sats)} className="px-2.5 text-xs tabular-nums">{short.format(sats)}</ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Input inputMode="numeric" value={custom} placeholder={t('Other')} aria-label={t('Other amount in sats')} disabled={disabled}
            aria-invalid={tooMuch || undefined} className="h-8 w-28 text-sm tabular-nums"
            onChange={(changeEvent) => {
              const digits = changeEvent.target.value.replace(/\D/g, '').slice(0, 10);
              setCustom(digits);
              onChange({ ...value, sats: Number(digits) });
            }} />
        </div>
        {tooMuch && <p className="text-xs text-destructive">{tf('Up to {sats} sats', { sats: number.format(MAX_NEW_GOAL_SATS) })}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <span id={daysId} className="text-sm">{t('Open for')}</span>
        <ToggleGroup type="single" variant="outline" size="sm" value={String(value.days)} disabled={disabled}
          onValueChange={(days) => days && onChange({ ...value, days: Number(days) })} aria-labelledby={daysId}>
          {GOAL_DAYS.map(days => (
            <ToggleGroupItem key={days} value={String(days)} className="px-2.5 text-xs">
              {days === 0 ? t('No end') : tf('{n}d', { n: number.format(days) })}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </section>
  );
}
