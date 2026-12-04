import { addDays, differenceInMonths, differenceInYears, intlFormatDistance, startOfDay } from 'date-fns';

import { locale } from '@/lib/i18n';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const justNow = intlFormatDistance(0, 0, { locale: locale() });
const elapsed = new Intl.RelativeTimeFormat(locale(), { numeric: 'always' });

/** Both timestamps are milliseconds. Fresh messages keep one label for their first minute. */
export function relativeLabel(timestamp: number, now: number, dateOnly = false) {
  const delta = timestamp - now;
  const age = Math.abs(delta);
  if (!dateOnly && age < MINUTE) return { label: justNow, next: timestamp + MINUTE };

  if (!dateOnly && age < DAY) {
    const unit = age < HOUR ? 'minute' : 'hour';
    const size = unit === 'minute' ? MINUTE : HOUR;
    const count = Math.floor(age / size);
    const next = delta > 0 ? timestamp - count * size + 1 : timestamp + (count + 1) * size;
    return { label: intlFormatDistance(timestamp, now, { unit, numeric: 'always', locale: locale() }), next };
  }

  const day = startOfDay(timestamp);
  const today = startOfDay(now);
  const years = differenceInYears(day, today);
  const months = differenceInMonths(day, today);
  const label = years ? elapsed.format(years, 'year') : months ? elapsed.format(months, 'month')
    : intlFormatDistance(day, today, { unit: 'day', numeric: +day === +today ? 'auto' : 'always', locale: locale() });
  const midnight = addDays(today, 1).getTime();
  const next = !dateOnly && delta >= DAY ? Math.min(midnight, timestamp - DAY + 1) : midnight;
  return { label, next };
}

// All visible timestamps share one alarm, even in a long chat. Old labels sleep
// until their next unit boundary; returning to a suspended tab refreshes immediately.
type Watch = (now: number) => number;
const watches = new Set<Watch>();
let timer: ReturnType<typeof setTimeout> | undefined;
let deadline = Infinity;

function schedule(next: number) {
  if (next >= deadline || document.hidden) return;
  clearTimeout(timer);
  deadline = next;
  timer = setTimeout(refresh, Math.min(DAY, Math.max(0, next - Date.now())));
}

function refresh() {
  clearTimeout(timer);
  deadline = Infinity;
  if (document.hidden) return;
  const now = Date.now();
  let next = Infinity;
  for (const watch of watches) next = Math.min(next, watch(now));
  schedule(next);
}

export function watchRelativeTime(timestamp: number, dateOnly: boolean) {
  let label = '';
  let next = -Infinity;
  let last = -Infinity;
  function read(now: number) {
    if (now >= next || now < last) ({ label, next } = relativeLabel(timestamp, now, dateOnly));
    last = now;
    return label;
  }
  return {
    getSnapshot: () => read(Date.now()),
    subscribe(notify: () => void) {
      let previous = read(Date.now());
      const watch = (now: number) => {
        const current = read(now);
        if (current !== previous) { previous = current; notify(); }
        return next;
      };
      if (!watches.size) document.addEventListener('visibilitychange', refresh);
      watches.add(watch);
      schedule(next);
      return () => {
        watches.delete(watch);
        if (!watches.size) {
          clearTimeout(timer);
          deadline = Infinity;
          document.removeEventListener('visibilitychange', refresh);
        }
      };
    },
  };
}
