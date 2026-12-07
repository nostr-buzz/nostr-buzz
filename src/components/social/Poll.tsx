import type { NostrEvent } from '@nostrify/nostrify';
import { Check, Loader2, Plus, X } from 'lucide-react';
import { useId, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { usePollVotes, useVote } from '@/hooks/usePoll';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import { MAX_OPTION_LENGTH, MAX_POLL_OPTIONS, MIN_POLL_OPTIONS, parsePoll, pollEnded, type PollDraft } from '@/lib/social/polls';
import { cn } from '@/lib/utils';

/** "in 2 days", "in 5 hours" in the app's language. */
function timeLeft(endsAt: number, now: number): string {
  const seconds = endsAt - now;
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  if (seconds >= 86_400) return format.format(Math.round(seconds / 86_400), 'day');
  if (seconds >= 3600) return format.format(Math.round(seconds / 3600), 'hour');
  return format.format(Math.max(1, Math.round(seconds / 60)), 'minute');
}

/** A poll inside a post: choose and vote, then the results. */
export function PollView({ event }: { event: NostrEvent }) {
  const poll = useMemo(() => parsePoll(event), [event]);
  const { user } = useCurrentUser();
  const { tally, isPending } = usePollVotes(poll);
  const vote = useVote(poll);
  const { toast } = useToast();
  const [picked, setPicked] = useState<string[]>([]);
  const [peek, setPeek] = useState(false);
  const [now] = useState(() => Date.now() / 1000);
  const groupId = useId();
  if (!poll) return null;

  const ended = pollEnded(poll, now);
  const voted = !!tally?.mine;
  const results = ended || voted || !user || peek;
  const total = tally?.voters ?? 0;
  const top = Math.max(0, ...poll.options.map(option => tally?.counts.get(option.id) ?? 0));
  const percent = new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 });
  const number = new Intl.NumberFormat(locale());

  const send = (choices: string[]) => vote.mutate(choices, {
    onSuccess: () => setPicked([]),
    onError: (error) => toast({ title: t('Could not vote'), description: error.message, variant: 'destructive' }),
  });
  const choose = (id: string) => {
    if (vote.isPending) return;
    if (!poll.multiple) send([id]);
    else setPicked(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  };

  return (
    <div className="mt-3 space-y-2" role="group" aria-labelledby={groupId}>
      <span id={groupId} className="sr-only">{poll.multiple ? t('Poll, choose one or more') : t('Poll, choose one')}</span>
      {poll.options.map(option => {
        const count = tally?.counts.get(option.id) ?? 0;
        const share = total ? count / total : 0;
        const mine = tally?.mine?.includes(option.id);
        const leading = count === top && count > 0;
        if (results) {
          return (
            <div key={option.id} className="relative isolate flex min-h-11 items-center gap-2 overflow-hidden rounded-xl border px-3 py-2">
              <span aria-hidden="true"
                className={cn('absolute inset-y-0 start-0 -z-10 motion-safe:transition-[width] motion-safe:duration-500', leading ? 'bg-primary/35' : 'bg-muted')}
                style={{ width: `${Math.round(share * 100)}%` }} />
              <span dir="auto" className={cn('min-w-0 flex-1 break-words', leading && 'font-semibold')}>{option.label}</span>
              {mine && <Check aria-label={t('Your vote')} className="size-4 shrink-0 text-amber-700 dark:text-amber-400" />}
              <span className="shrink-0 text-sm tabular-nums">{isPending ? '' : percent.format(share)}</span>
            </div>
          );
        }
        const selected = picked.includes(option.id);
        return (
          <button key={option.id} type="button" onClick={() => choose(option.id)} disabled={vote.isPending}
            role={poll.multiple ? 'checkbox' : undefined} aria-checked={poll.multiple ? selected : undefined}
            className={cn(
              'flex min-h-11 w-full items-center gap-3 rounded-xl border px-3 py-2 text-start motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              selected ? 'border-primary bg-primary/10' : 'hover:border-primary/60 hover:bg-primary/5',
            )}>
            <span aria-hidden="true" className={cn('grid size-5 shrink-0 place-items-center border-2', poll.multiple ? 'rounded-md' : 'rounded-full',
              selected ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/50')}>
              {selected && <Check className="size-3.5" strokeWidth={3} />}
            </span>
            <span dir="auto" className="min-w-0 flex-1 break-words">{option.label}</span>
            {vote.isPending && vote.variables?.includes(option.id) && <Loader2 className="size-4 shrink-0 motion-safe:animate-spin" />}
          </button>
        );
      })}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <span className="tabular-nums">{total === 1 ? t('1 vote') : tf('{n} votes', { n: number.format(total) })}</span>
        <span aria-hidden="true">·</span>
        <span>{ended ? t('Final results') : poll.endsAt ? timeLeft(poll.endsAt, now) : t('No end date')}</span>
        {!ended && !voted && user && (
          <button type="button" onClick={() => setPeek(!peek)} className="ms-auto rounded font-medium text-amber-700 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:text-amber-400">
            {peek ? t('Vote') : t('Show results')}
          </button>
        )}
      </div>
      {poll.multiple && !results && (
        <Button size="sm" className="rounded-full px-5" disabled={!picked.length || vote.isPending} onClick={() => send(picked)}>
          {vote.isPending && <Loader2 className="motion-safe:animate-spin" />}{t('Vote')}
        </Button>
      )}
    </div>
  );
}

const DURATIONS = [1, 3, 7, 0];

/** The poll part of the composer: options, single or multiple choice, and how long it runs. */
export function PollEditor({ value, onChange, onRemove, disabled }: {
  value: PollDraft;
  onChange: (value: PollDraft) => void;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const multipleId = useId();
  const number = new Intl.NumberFormat(locale());
  const setOption = (index: number, text: string) => onChange({ ...value, options: value.options.map((item, i) => i === index ? text : item) });
  return (
    <section aria-label={t('Poll')} className="mt-2 space-y-2 rounded-xl border p-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{t('Poll')}</h3>
        <Button type="button" variant="ghost" size="sm" className="-me-1 rounded-full text-muted-foreground" onClick={onRemove} disabled={disabled}>
          {t('Remove poll')}
        </Button>
      </div>
      {value.options.map((option, index) => (
        <div key={index} className="flex items-center gap-1">
          <Input value={option} onChange={(event) => setOption(index, event.target.value)} maxLength={MAX_OPTION_LENGTH} dir="auto" disabled={disabled}
            placeholder={tf('Option {n}', { n: number.format(index + 1) })} aria-label={tf('Option {n}', { n: number.format(index + 1) })} />
          {value.options.length > MIN_POLL_OPTIONS && (
            <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full text-muted-foreground" disabled={disabled}
              aria-label={tf('Remove option {n}', { n: number.format(index + 1) })}
              onClick={() => onChange({ ...value, options: value.options.filter((_, i) => i !== index) })}>
              <X />
            </Button>
          )}
        </div>
      ))}
      {value.options.length < MAX_POLL_OPTIONS && (
        <Button type="button" variant="ghost" size="sm" className="rounded-full text-amber-700 dark:text-amber-400" disabled={disabled}
          onClick={() => onChange({ ...value, options: [...value.options, ''] })}>
          <Plus />{t('Add option')}
        </Button>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <label htmlFor={multipleId} className="flex items-center gap-2 text-sm">
          <Switch id={multipleId} checked={value.multiple} onCheckedChange={(multiple) => onChange({ ...value, multiple })} disabled={disabled} />
          {t('Multiple choice')}
        </label>
        <ToggleGroup type="single" variant="outline" size="sm" value={String(value.days)} disabled={disabled}
          onValueChange={(days) => days && onChange({ ...value, days: Number(days) })} aria-label={t('Poll length')}>
          {DURATIONS.map(days => (
            <ToggleGroupItem key={days} value={String(days)} className="px-2.5 text-xs">
              {days === 0 ? t('No end') : tf('{n}d', { n: number.format(days) })}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </section>
  );
}
