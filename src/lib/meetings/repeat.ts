/** A meeting that comes back: same wall-clock time in the host's time zone, whatever daylight saving does. */
export const repeatOptions = ['daily', 'weekly', 'monthly'] as const;
export type Repeat = typeof repeatOptions[number];
/** `zone` is the host's IANA time zone. */
export type MeetingRepeat = { every: Repeat; zone: string };
export type Repeating = { startsAt: number; repeat?: MeetingRepeat };

const DAY = 86_400_000;
/** A meeting that began this recently is still the one to join. */
const UNDER_WAY = 60 * 60_000;

const clocks = new Map<string, Intl.DateTimeFormat>();
function clock(zone: string) {
  let found = clocks.get(zone);
  if (!found) {
    const at = (timeZone: string) => new Intl.DateTimeFormat('en-US', {
      timeZone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    try { found = at(zone); }
    // An older browser may not know a renamed zone. The day is right; the hour can be off after a clock change.
    catch { found = at('UTC'); }
    clocks.set(zone, found);
  }
  return found;
}

/** What the zone's clocks show at `ms`, written as if it were UTC. */
export function wallAt(ms: number, zone: string) {
  const part: Record<string, number> = {};
  for (const { type, value } of clock(zone).formatToParts(ms)) part[type] = Number(value);
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
}

/** A repeated wall time means its first pass, and a skipped one moves past the gap, as calendars do. */
function instantOf(wall: number, zone: string) {
  const offset = (ms: number) => wallAt(ms, zone) - ms;
  const before = offset(wall - DAY);
  const first = wall - before;
  const after = offset(first);
  if (after === before) return first;
  const second = wall - after;
  return offset(second) === after ? second : first;
}

/** The nth wall time. A month without that day uses its last day. */
function nthWall(first: number, every: Repeat, n: number) {
  if (every !== 'monthly') return first + n * (every === 'daily' ? 1 : 7) * DAY;
  const date = new Date(first);
  const month = date.getUTCMonth() + n;
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), month + 1, 0)).getUTCDate();
  return Date.UTC(date.getUTCFullYear(), month, Math.min(date.getUTCDate(), lastDay)) + first % DAY;
}

/** The meeting to show at `now` (Unix seconds, as is the answer): the one under way, or the next. Its `wall` is the host's clock. */
export function currentStart({ startsAt, repeat }: Repeating, now: number): { startsAt: number; wall: number } {
  const first = startsAt * 1000;
  if (!repeat) return { startsAt, wall: first };
  const from = now * 1000 - UNDER_WAY;
  const wall = wallAt(first, repeat.zone);
  if (first >= from) return { startsAt, wall };
  const step = { daily: 1, weekly: 7, monthly: 31 }[repeat.every] * DAY;
  for (let n = Math.max(1, Math.floor((from - first) / step) - 1); ; n++) {
    const next = nthWall(wall, repeat.every, n);
    const at = instantOf(next, repeat.zone);
    if (at >= from) return { startsAt: at / 1000, wall: next };
  }
}

const wallStamp = (wall: number) => new Date(wall).toISOString().slice(0, 19).replace(/[-:]/g, '');
const offsetText = (ms: number) => {
  const minutes = Math.round(Math.abs(ms) / 60_000);
  return (ms < 0 ? '-' : '+') + String(Math.floor(minutes / 60)).padStart(2, '0') + String(minutes % 60).padStart(2, '0');
};

/** RFC 5545 wants the zone's clock changes in the file: those of the next five years. */
function timeZoneLines(zone: string, from: number) {
  const offset = (ms: number) => wallAt(ms, zone) - ms;
  const start = Math.floor((from - 366 * DAY) / DAY) * DAY;
  const observance = (at: number, before: number, after: number) => {
    const name = after > before ? 'DAYLIGHT' : 'STANDARD';
    return ['BEGIN:' + name, 'DTSTART:' + wallStamp(at + before),
      'TZOFFSETFROM:' + offsetText(before), 'TZOFFSETTO:' + offsetText(after), 'END:' + name];
  };
  let current = offset(start);
  const lines = observance(start, current, current);
  for (let day = start; day < from + 5 * 366 * DAY; day += DAY) {
    const next = offset(day + DAY);
    if (next === current) continue;
    let low = day;
    let high = day + DAY;
    while (high - low > 60_000) {
      const middle = Math.floor((low + high) / 120_000) * 60_000;
      if (offset(middle) === current) low = middle; else high = middle;
    }
    lines.push(...observance(high, current, next));
    current = next;
  }
  return ['BEGIN:VTIMEZONE', 'TZID:' + zone, ...lines, 'END:VTIMEZONE'];
}

/** Calendars leave out a wall time the clocks skip, and we hold that meeting past the gap: those of the next five years. */
function skippedStarts(first: number, { every, zone }: MeetingRepeat, from: number) {
  const found: string[] = [];
  for (let n = 0; ; n++) {
    const wall = nthWall(first, every, n);
    if (wall > from + 5 * 366 * DAY) return found;
    if (wall < from) continue;
    const held = wallAt(instantOf(wall, zone), zone);
    if (held !== wall) found.push('RDATE;TZID=' + zone + ':' + wallStamp(held));
  }
}

/** The calendar lines of a repeating meeting, beginning with the one shown now. */
export function repeatCalendar(startsAt: number, { every, zone }: MeetingRepeat, now: number) {
  const { startsAt: at, wall } = currentStart({ startsAt, repeat: { every, zone } }, now);
  const day = new Date(wallAt(startsAt * 1000, zone)).getUTCDate();
  // The 31st in a 30-day month: the last of these days that the month has.
  const days = day > 28 ? Array.from({ length: day - 27 }, (_, i) => 28 + i).join(',') : '';
  const rule = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY' }[every]
    + (every === 'monthly' && days ? ';BYMONTHDAY=' + days + ';BYSETPOS=-1' : '');
  return {
    zone: timeZoneLines(zone, at * 1000),
    event: ['DTSTART;TZID=' + zone + ':' + wallStamp(wall), 'RRULE:FREQ=' + rule, ...skippedStarts(wallAt(startsAt * 1000, zone), { every, zone }, wall)],
    // Calendars read a repeated wall time as its first pass: the first meeting, set for the second one, is moved there.
    moved: instantOf(wall, zone) === at * 1000 ? undefined
      : ['RECURRENCE-ID;TZID=' + zone + ':' + wallStamp(wall), 'DTSTART:' + wallStamp(at * 1000) + 'Z'],
  };
}
