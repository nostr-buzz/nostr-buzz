const SECOND = 1000;
const DAY = 86_400 * SECOND;
const units = [
  ['year', 365 * DAY], ['month', 30 * DAY], ['day', DAY],
  ['hour', 3600 * SECOND], ['minute', 60 * SECOND], ['second', SECOND],
] as const;
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'always' });
const natural = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

function calendarDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Both timestamps are milliseconds. The deadline is when the visible label changes. */
export function relativeLabel(timestamp: number, now: number, dateOnly = false) {
  const today = dateOnly ? new Date(now) : undefined;
  const delta = today ? calendarDay(new Date(timestamp)) - calendarDay(today) : timestamp - now;
  const age = Math.abs(delta);
  const index = units.findIndex(([, size]) => age >= size);
  const [unit, size] = units[index < 0 ? units.length - 1 : index];
  const count = Math.floor(age / size);
  const label = dateOnly && !delta ? natural.format(0, 'day')
    : !count ? natural.format(0, 'second') : relative.format(Math.sign(delta) * count, unit);
  let next: number;
  if (today) {
    today.setHours(24, 0, 0, 0);
    next = today.getTime();
  } else if (delta > 0 && count > 0) {
    next = timestamp - count * size + 1;
  } else {
    const boundary = index > 0 ? units[index - 1][1] : Infinity;
    next = timestamp + Math.min((count + 1) * size, boundary);
  }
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
