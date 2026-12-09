import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { decodeGeohash, type LatLon } from '@/lib/geohash';
import { sanitizeUrl } from '@/lib/sanitize';

/** NIP-52: an all-day (date-based) calendar event. */
export const DATE_EVENT = 31922;
/** NIP-52: a calendar event at a time. */
export const TIME_EVENT = 31923;
/** NIP-52: someone's answer to a calendar event. */
export const RSVP = 31925;
export const CALENDAR_KINDS = [DATE_EVENT, TIME_EVENT];

export const DAY = 86_400;
const HOUR = 3_600;
/** Year 3000: anything later is a mistake (milliseconds, most often). */
const LATEST = 32_503_680_000;
const HEX64 = /^[0-9a-f]{64}$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const now = () => Math.floor(Date.now() / 1000);

export type RsvpStatus = 'accepted' | 'tentative' | 'declined';

export interface CalendarEvent {
  event: NostrEvent;
  author: string;
  identifier: string;
  /** `<kind>:<author>:<d>`, the address answers point to. */
  coordinate: string;
  title: string;
  description: string;
  image?: string;
  locations: string[];
  /** Where it is, from its geohash, when that is precise enough to map. */
  place?: LatLon;
  hashtags: string[];
  participants: { pubkey: string; role: string }[];
  links: string[];
  allDay: boolean;
  /** Unix seconds. All day: midnight UTC of its first date. */
  start: number;
  /** Exclusive end in unix seconds, when it has one. All day: midnight UTC of the day after. */
  end?: number;
  /** IANA time zone it was planned in. */
  timeZone?: string;
}

function first(event: NostrEvent, name: string): string | undefined {
  return event.tags.find(([key]) => key === name)?.[1];
}

/** `YYYY-MM-DD` as midnight UTC, in seconds; undefined unless it is a real date. */
export function dateSeconds(value: string | undefined): number | undefined {
  const match = value ? ISO_DATE.exec(value.trim()) : null;
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  // 2026-02-30 rolls over to March: not a date.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return time / 1000;
}

/** Midnight UTC seconds as `YYYY-MM-DD`. */
export function isoDate(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

function timestamp(value: string | undefined): number | undefined {
  if (!value || !/^\d{1,12}$/.test(value.trim())) return undefined;
  const number = Number(value);
  return number > 0 && number < LATEST ? number : undefined;
}

function validZone(zone: string | undefined): string | undefined {
  if (!zone || zone.length > 64) return undefined;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
}

export function calendarCoordinate(kind: number, pubkey: string, identifier: string): string {
  return `${kind}:${pubkey}:${identifier}`;
}

/** A calendar event with a title and a valid start, or undefined. */
export function parseCalendarEvent(event: NostrEvent): CalendarEvent | undefined {
  if (!CALENDAR_KINDS.includes(event.kind)) return undefined;
  const identifier = first(event, 'd');
  if (identifier === undefined || identifier.length > 256) return undefined;
  const title = (first(event, 'title') || first(event, 'name') || '').trim().slice(0, 200);
  if (!title) return undefined;
  const allDay = event.kind === DATE_EVENT;
  const start = allDay ? dateSeconds(first(event, 'start')) : timestamp(first(event, 'start'));
  if (start === undefined) return undefined;
  const end = allDay ? dateSeconds(first(event, 'end')) : timestamp(first(event, 'end'));
  const geohash = first(event, 'g');
  return {
    event,
    author: event.pubkey,
    identifier,
    coordinate: calendarCoordinate(event.kind, event.pubkey, identifier),
    title,
    description: event.content.trim().slice(0, 8000) || (first(event, 'summary') ?? '').trim().slice(0, 2000),
    image: sanitizeUrl(first(event, 'image')),
    locations: [...new Set(event.tags.filter(([key, value]) => key === 'location' && value?.trim())
      .map(([, value]) => value.trim().slice(0, 300)))].slice(0, 5),
    // Five characters is a few kilometres: anything coarser is no use on a map.
    place: geohash && geohash.trim().length >= 5 ? decodeGeohash(geohash) : undefined,
    hashtags: [...new Set(event.tags.filter(([key, value]) => key === 't' && value)
      .map(([, value]) => value.toLowerCase().slice(0, 40)))].slice(0, 8),
    participants: [...new Map(event.tags.filter(([key, pubkey]) => key === 'p' && HEX64.test(pubkey ?? ''))
      .map(([, pubkey, , role]) => [pubkey, { pubkey, role: (role ?? '').trim().slice(0, 40) }])).values()].slice(0, 50),
    links: [...new Set(event.tags.filter(([key]) => key === 'r').map(([, value]) => sanitizeUrl(value))
      .filter((url): url is string => !!url))].slice(0, 5),
    allDay,
    start,
    end: end !== undefined && end > start ? end : undefined,
    timeZone: allDay ? undefined : validZone(first(event, 'start_tzid')),
  };
}

/** The newest version of each calendar event (an address can be published many times). */
export function latestCalendarEvents(events: NostrEvent[]): CalendarEvent[] {
  const newest = new Map<string, NostrEvent>();
  for (const event of events) {
    const identifier = first(event, 'd');
    if (!CALENDAR_KINDS.includes(event.kind) || identifier === undefined) continue;
    const key = calendarCoordinate(event.kind, event.pubkey, identifier);
    const known = newest.get(key);
    if (!known || event.created_at > known.created_at || (event.created_at === known.created_at && event.id < known.id)) newest.set(key, event);
  }
  return [...newest.values()].flatMap((event) => parseCalendarEvent(event) ?? []);
}

/** Midnight here, today, as midnight UTC of the same date: how all-day dates compare with now. */
function todayAsDate(at: number): number {
  const date = new Date(at * 1000);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 1000;
}

/** When it starts here: all-day dates begin at local midnight. */
export function startsLocal(event: Pick<CalendarEvent, 'allDay' | 'start'>): number {
  if (!event.allDay) return event.start;
  const date = new Date(event.start * 1000);
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()).getTime() / 1000;
}

/** Over: past its end, or its day, or an hour after it started when it names no end. */
export function isOver(event: Pick<CalendarEvent, 'allDay' | 'start' | 'end'>, at = now()): boolean {
  if (event.allDay) return todayAsDate(at) >= (event.end ?? event.start + DAY);
  return at >= (event.end ?? event.start + HOUR);
}

export function calendarRoute(event: Pick<CalendarEvent, 'event' | 'identifier'>, relays: string[] = []): string {
  return '/' + nip19.naddrEncode({ kind: event.event.kind, pubkey: event.event.pubkey, identifier: event.identifier, relays: relays.slice(0, 2) });
}

export interface CalendarDraft {
  identifier: string;
  title: string;
  description: string;
  image?: string;
  location?: string;
  hashtags: string[];
  allDay: boolean;
  /** Unix seconds; all day: midnight UTC of the first date. */
  start: number;
  /** Exclusive; all day: midnight UTC of the day after the last. */
  end?: number;
  timeZone?: string;
}

/** Tags this app writes; any other tag of an edited event (people, links, a geohash) is kept. */
const MANAGED = new Set(['d', 'title', 'name', 'summary', 'image', 'location', 't', 'start', 'end', 'start_tzid', 'end_tzid', 'D', 'alt', 'client']);
/** At most a year of day tags. */
const MAX_DAYS = 366;

/** The `D` tags of a timed event: every day (counted from 1970, UTC) it touches. */
export function dayTags(start: number, end?: number): string[][] {
  const from = Math.floor(start / DAY);
  const to = Math.min(Math.floor(((end ?? start + 1) - 1) / DAY), from + MAX_DAYS - 1);
  return Array.from({ length: Math.max(1, to - from + 1) }, (_, index) => ['D', String(from + index)]);
}

export function calendarTags(draft: CalendarDraft, base: string[][] = []): string[][] {
  const when = draft.allDay
    ? [['start', isoDate(draft.start)], ...(draft.end ? [['end', isoDate(draft.end)]] : [])]
    : [
      ['start', String(draft.start)],
      ...(draft.end ? [['end', String(draft.end)]] : []),
      ...(draft.timeZone ? [['start_tzid', draft.timeZone]] : []),
      ...dayTags(draft.start, draft.end),
    ];
  return [
    ['d', draft.identifier],
    ['title', draft.title],
    ...(draft.image ? [['image', draft.image]] : []),
    ...(draft.location ? [['location', draft.location]] : []),
    ...when,
    ...draft.hashtags.map((tag) => ['t', tag]),
    ...base.filter(([name]) => !MANAGED.has(name)),
    ['alt', `Event: ${draft.title}`],
  ];
}

export interface Rsvp {
  event: NostrEvent;
  pubkey: string;
  status: RsvpStatus;
  identifier: string;
}

/** An answer to the calendar event at `coordinate`, or undefined. */
export function parseRsvp(event: NostrEvent, coordinate: string): Rsvp | undefined {
  if (event.kind !== RSVP || !event.tags.some(([key, value]) => key === 'a' && value === coordinate)) return undefined;
  const identifier = first(event, 'd');
  const status = first(event, 'status')?.trim().toLowerCase();
  if (identifier === undefined || (status !== 'accepted' && status !== 'tentative' && status !== 'declined')) return undefined;
  return { event, pubkey: event.pubkey, status, identifier };
}

/** Each person's newest answer to one calendar event. */
export function latestRsvps(events: NostrEvent[], coordinate: string): Map<string, Rsvp> {
  const answers = new Map<string, Rsvp>();
  for (const event of events) {
    const rsvp = parseRsvp(event, coordinate);
    if (!rsvp) continue;
    const known = answers.get(rsvp.pubkey);
    if (!known || event.created_at > known.event.created_at || (event.created_at === known.event.created_at && event.id < known.event.id)) {
      answers.set(rsvp.pubkey, rsvp);
    }
  }
  return answers;
}

export function rsvpTags(event: Pick<CalendarEvent, 'coordinate' | 'author' | 'event'>, status: RsvpStatus, identifier: string): string[][] {
  return [
    ['a', event.coordinate],
    ['e', event.event.id],
    ['d', identifier],
    ['status', status],
    ...(status === 'declined' ? [] : [['fb', 'busy']]),
    ['p', event.author],
  ];
}

function icsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function icsTime(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Lines of at most 75 bytes, longer ones continued on the next line after a space (RFC 5545). */
function fold(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** The event as an .ics file, for any calendar app. */
export function calendarIcs(event: CalendarEvent, url: string, at = now()): string {
  const when = event.allDay
    ? [`DTSTART;VALUE=DATE:${isoDate(event.start).replace(/-/g, '')}`, `DTEND;VALUE=DATE:${isoDate(event.end ?? event.start + DAY).replace(/-/g, '')}`]
    : [`DTSTART:${icsTime(event.start)}`, ...(event.end ? [`DTEND:${icsTime(event.end)}`] : [])];
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//nostr.buzz//Events//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${icsText(event.coordinate)}@nostr.buzz`,
    `DTSTAMP:${icsTime(at)}`,
    ...when,
    `SUMMARY:${icsText(event.title)}`,
    ...(event.description ? [`DESCRIPTION:${icsText(event.description)}`] : []),
    ...(event.locations.length ? [`LOCATION:${icsText(event.locations.join(', '))}`] : []),
    `URL:${url}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
