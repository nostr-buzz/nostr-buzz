import { repeatCalendar, type MeetingRepeat } from './repeat';

export const reminderOptions = [5, 15, 30, 60, 1440] as const;
export type ReminderMinutes = typeof reminderOptions[number] | null;
export type MeetingSchedule = { startsAt: number; reminderMinutes: ReminderMinutes; repeat?: MeetingRepeat };

/** A skipped wall time has no start, and a repeated wall time has two, with different offsets. */
export function localStartChoices(value: string): number[] {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return [];
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return [];
  const wallTime = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  if (wallTime(date) !== value) return [];
  const nextDay = new Date(date.getTime() + 86_400_000);
  const repeatedMinutes = nextDay.getTimezoneOffset() - date.getTimezoneOffset();
  const later = new Date(date.getTime() + repeatedMinutes * 60_000);
  return repeatedMinutes > 0 && wallTime(later) === value
    ? [date.getTime() / 1000, later.getTime() / 1000] : [date.getTime() / 1000];
}

export function formatStart(startsAt: number, locale?: string) {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(startsAt * 1000);
}

function calendarText(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/\r\n|[\r\n]/g, '\\n')
    .replace(/\p{Cc}/gu, '').replace(/([,;])/g, '\\$1');
}

/** RFC 5545 limits physical lines to 75 octets, including the continuation space. */
function folded(line: string) {
  const utf8 = new TextEncoder();
  let result = '';
  let bytes = 0;
  for (const char of line) {
    const width = utf8.encode(char).length;
    if (bytes + width > 75) {
      result += '\r\n ';
      bytes = 1;
    }
    result += char;
    bytes += width;
  }
  return result;
}

const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

export function meetingCalendar(title: string, link: URL, schedule: MeetingSchedule, generated = new Date()) {
  const summary = calendarText(title);
  const repeating = schedule.repeat && repeatCalendar(schedule.startsAt, schedule.repeat, generated.getTime() / 1000);
  const event = (when: string[]) => [
    'BEGIN:VEVENT', 'UID:' + calendarText(link.href), 'DTSTAMP:' + stamp(generated), ...when, 'CLASS:PRIVATE', 'SUMMARY:' + summary,
    'URL:' + link.href, 'DESCRIPTION:' + calendarText(link.href),
    ...(schedule.reminderMinutes === null ? [] : [
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT' + schedule.reminderMinutes + 'M',
      'DESCRIPTION:' + summary, 'END:VALARM',
    ]),
    'END:VEVENT',
  ];
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//nostr.buzz//Meetings//EN', ...(repeating?.zone ?? []),
    ...event(repeating?.event ?? ['DTSTART:' + stamp(new Date(schedule.startsAt * 1000))]),
    ...(repeating?.moved ? event(repeating.moved) : []),
    'END:VCALENDAR',
  ].map(folded).join('\r\n') + '\r\n';
}
