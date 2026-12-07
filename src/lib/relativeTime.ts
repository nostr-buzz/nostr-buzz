import { addDays, differenceInMonths, differenceInYears, intlFormatDistance, startOfDay } from 'date-fns';

import { language, locale, t } from '@/lib/i18n';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const justNow = intlFormatDistance(0, 0, { locale: locale() });
const elapsed = new Intl.RelativeTimeFormat(locale(), { numeric: 'always' });

const narrowUnit = (unit: 'minute' | 'hour' | 'day') => new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'narrow' });
const narrowElapsed = new Intl.RelativeTimeFormat(locale(), { style: 'narrow', numeric: 'always' });
const shortMonthDay = new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric' });
const shortDate = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' });
const units = { minute: narrowUnit('minute'), hour: narrowUnit('hour'), day: narrowUnit('day') };
const shortUnit = (unit: 'minute' | 'hour' | 'day') => new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'short' });
/** English reads best as "5m"; other languages narrow units to Latin letters, so they keep "5 min". */
const leftUnits = language() === 'en' ? units : { minute: shortUnit('minute'), hour: shortUnit('hour'), day: shortUnit('day') };

/** "5m", "3h", "2d", then the date: the age of a post in a feed, where room is short. */
function shortLabel(timestamp: number, now: number) {
  const age = Math.max(0, now - timestamp);
  if (age < MINUTE) return { label: t('now'), next: timestamp + MINUTE };
  for (const [unit, size, limit] of [['minute', MINUTE, HOUR], ['hour', HOUR, DAY], ['day', DAY, 7 * DAY]] as const) {
    if (age >= limit) continue;
    const count = Math.floor(age / size);
    // English reads best as "5m"; other languages keep their own narrow "5 min ago".
    const label = language() === 'en' ? units[unit].format(count) : narrowElapsed.format(-count, unit);
    return { label, next: timestamp + (count + 1) * size };
  }
  const date = new Date(timestamp);
  const label = date.getFullYear() === new Date(now).getFullYear() ? shortMonthDay.format(date) : shortDate.format(date);
  return { label, next: addDays(startOfDay(now), 1).getTime() };
}

/** Both timestamps are milliseconds. Fresh messages keep one label for their first minute. */
export function relativeLabel(timestamp: number, now: number, dateOnly = false, short = false) {
  if (short && !dateOnly) return shortLabel(timestamp, now);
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

/**
 * Time left until `expiresAt` (milliseconds), rounded up: "5m", "3h", "2d" (each language's
 * own narrow units). For disappearing messages.
 */
export function timeLeftLabel(expiresAt: number, now: number) {
  const left = Math.max(0, expiresAt - now);
  for (const [unit, size, limit] of [['minute', MINUTE, HOUR], ['hour', HOUR, DAY], ['day', DAY, Infinity]] as const) {
    if (left >= limit) continue;
    const count = Math.max(1, Math.ceil(left / size));
    return { label: leftUnits[unit].format(count), next: expiresAt - (count - 1) * size };
  }
  return { label: '', next: Infinity };
}

export function watchRelativeTime(timestamp: number, dateOnly: boolean, short = false) {
  return watchLabel((now) => relativeLabel(timestamp, now, dateOnly, short));
}

/** The time left until `expiresAt` (milliseconds), on the same shared alarm as other labels. */
export function watchTimeLeft(expiresAt: number) {
  return watchLabel((now) => timeLeftLabel(expiresAt, now));
}

function watchLabel(compute: (now: number) => { label: string; next: number }) {
  let label = '';
  let next = -Infinity;
  let last = -Infinity;
  function read(now: number) {
    if (now >= next || now < last) ({ label, next } = compute(now));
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
