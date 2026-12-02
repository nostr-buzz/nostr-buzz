import { useMemo, useSyncExternalStore } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { watchRelativeTime } from '@/lib/relativeTime';
import { cn } from '@/lib/utils';

const exactDay = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
const exactTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'long' });

const clockTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/** `clock` shows the time of day (as in a chat bubble) in place of "5 minutes ago". */
type Props = { seconds: number; dateOnly?: boolean; clock?: boolean; className?: string };

export function RelativeTime({ seconds, ...props }: Props) {
  const date = new Date(seconds * 1000);
  return Number.isFinite(date.getTime()) ? <TimeButton date={date} {...props} /> : null;
}

function TimeButton({ date, dateOnly = false, clock: showClock = false, className }: Omit<Props, 'seconds'> & { date: Date }) {
  const timestamp = date.getTime();
  const clock = useMemo(() => watchRelativeTime(timestamp, dateOnly), [timestamp, dateOnly]);
  const label = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getSnapshot);
  const exact = (dateOnly ? exactDay : exactTime).format(date);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" title={exact} onClick={event => event.stopPropagation()}
          className={cn('cursor-pointer rounded-sm border-0 text-start outline-none focus-visible:bg-primary focus-visible:text-primary-foreground forced-colors:focus-visible:outline-auto', className)}>
          <time dateTime={date.toISOString()} className={showClock ? 'tabular-nums' : undefined}>{showClock ? clockTime.format(date) : label}</time>
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label={dateOnly ? 'Exact date' : 'Exact date and time'} side="top" collisionPadding={12}
        onClick={event => event.stopPropagation()} className="z-[110] w-fit max-w-[calc(100vw-1.5rem)] border-0 px-3 py-2 text-sm tabular-nums">
        {exact}
      </PopoverContent>
    </Popover>
  );
}
