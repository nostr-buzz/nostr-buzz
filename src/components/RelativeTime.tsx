import { useMemo, useSyncExternalStore } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { watchRelativeTime } from '@/lib/relativeTime';
import { cn } from '@/lib/utils';

import { locale, t } from '@/lib/i18n';
const exactDay = new Intl.DateTimeFormat(locale(), { dateStyle: 'full' });
const exactTime = new Intl.DateTimeFormat(locale(), { dateStyle: 'full', timeStyle: 'long' });

// Always the 24-hour clock (20:45), whatever the device prefers.
const clockTime = new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const weekday = new Intl.DateTimeFormat(locale(), { weekday: 'short' });
const monthDay = new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric' });
const shortDate = new Intl.DateTimeFormat(locale(), { dateStyle: 'short' });

/** The shortest label that still places a moment: time today, weekday this week, then the date. */
function listTime(date: Date): string {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const time = date.getTime();
  if (time >= startOfToday) return clockTime.format(date);
  if (time >= startOfToday - 6 * 86_400_000) return weekday.format(date);
  return date.getFullYear() === now.getFullYear() ? monthDay.format(date) : shortDate.format(date);
}

const longDay = new Intl.DateTimeFormat(locale(), { dateStyle: 'long' });
const isOld = (date: Date) => Date.now() - date.getTime() > 7 * 86_400_000;

/**
 * `clock` shows the time of day (as in a chat bubble) in place of "5 minutes ago".
 * `compact` is for lists: "8:45 PM", "Mon", "Nov 3".
 * `dated` with `dateOnly` tells the date once a week has passed: "6 years ago" is the same for a whole year of days.
 * `short` is for feeds: "5m", "3h", "2d", "Nov 3".
 */
type Props = { seconds: number; dateOnly?: boolean; dated?: boolean; clock?: boolean; compact?: boolean; short?: boolean; interactive?: boolean; className?: string };

export function RelativeTime({ seconds, ...props }: Props) {
  const date = new Date(seconds * 1000);
  return Number.isFinite(date.getTime()) ? <TimeButton date={date} {...props} /> : null;
}

function TimeButton({ date, dateOnly = false, dated = false, clock: showClock = false, compact = false, short = false, interactive = true, className }: Omit<Props, 'seconds'> & { date: Date }) {
  const timestamp = date.getTime();
  const clock = useMemo(() => watchRelativeTime(timestamp, dateOnly, short), [timestamp, dateOnly, short]);
  const label = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getSnapshot);
  const exact = (dateOnly ? exactDay : exactTime).format(date);
  const time = <time dateTime={date.toISOString()} title={exact} className={cn((showClock || compact) && 'tabular-nums', !interactive && className)}>{showClock ? clockTime.format(date) : compact ? listTime(date) : dated && isOld(date) ? longDay.format(date) : label}</time>;
  if (!interactive) return time;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" title={exact} onClick={event => event.stopPropagation()}
          className={cn('cursor-pointer rounded-sm border-0 text-start outline-none focus-visible:bg-primary focus-visible:text-primary-foreground forced-colors:focus-visible:outline-auto', className)}>
          {time}
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label={dateOnly ? t('Exact date') : t('Exact date and time')} side="top" collisionPadding={12}
        onClick={event => event.stopPropagation()} className="z-[110] w-fit max-w-[calc(100vw-1.5rem)] border-0 px-3 py-2 text-sm tabular-nums">
        {exact}
      </PopoverContent>
    </Popover>
  );
}
