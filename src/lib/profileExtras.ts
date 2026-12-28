import type { NostrEvent } from '@nostrify/nostrify';

import { locale } from '@/lib/i18n';

/** A birthday (NIP-24), with any part left out. */
export interface Birthday {
  year?: number;
  month?: number;
  day?: number;
}

const whole = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : undefined;

/** The parts that make sense, or undefined when none do. */
export function readBirthday(value: unknown): Birthday | undefined {
  if (!value || typeof value !== 'object') return;
  const raw = value as Record<string, unknown>;
  const year = whole(raw.year, 1900, new Date().getFullYear());
  const month = whole(raw.month, 1, 12);
  // Day 31 of a 30-day month is no date; without a year February may have 29.
  const day = month === undefined ? undefined : whole(raw.day, 1, new Date(Date.UTC(year ?? 2000, month, 0)).getUTCDate());
  if (year === undefined && month === undefined) return;
  return { ...(year !== undefined && { year }), ...(month !== undefined && { month }), ...(day !== undefined && { day }) };
}

const parsed = new WeakMap<NostrEvent, { bot: boolean; birthday?: Birthday }>();

/** Profile fields of NIP-24 that the common metadata type leaves out or loosens. */
export function profileExtras(event: NostrEvent | undefined): { bot: boolean; birthday?: Birthday } {
  if (!event) return { bot: false };
  const known = parsed.get(event);
  if (known) return known;
  let extras: { bot: boolean; birthday?: Birthday } = { bot: false };
  try {
    const content: unknown = JSON.parse(event.content);
    if (content && typeof content === 'object') {
      const { bot, birthday } = content as Record<string, unknown>;
      extras = { bot: bot === true, birthday: readBirthday(birthday) };
    }
  } catch { /* Not JSON: nothing said. */ }
  parsed.set(event, extras);
  return extras;
}

/** "March 5", "5 March 1990", "1990", in the app's language. */
export function formatBirthday({ year, month, day }: Birthday): string {
  if (month === undefined) return new Intl.DateTimeFormat(locale(), { year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(year ?? 2000, 5, 15));
  return new Intl.DateTimeFormat(locale(), {
    month: 'long', ...(day !== undefined && { day: 'numeric' }), ...(year !== undefined && { year: 'numeric' }), timeZone: 'UTC',
  }).format(Date.UTC(year ?? 2000, month - 1, day ?? 1));
}
