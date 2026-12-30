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

/** A line someone added to their profile: a label, and a text or link. */
export interface ProfileField { label: string; value: string }
export const MAX_FIELDS = 40;

/** `fields` of the profile, as other apps write it: `[["Label", "value"], ...]`. */
function readFields(value: unknown): Pick<ProfileExtras, 'fields' | 'unreadFields'> {
  const fields: ProfileField[] = [];
  const unreadFields: string[][] = [];
  for (const row of Array.isArray(value) ? value as unknown[] : []) {
    if (!Array.isArray(row)) continue;
    const [label, text] = row as unknown[];
    const fine = typeof label === 'string' && typeof text === 'string' && !!label.trim() && !!text.trim() && label.length <= 100 && text.length <= 2000;
    if (fine && fields.length < MAX_FIELDS) fields.push({ label: label.trim(), value: text.trim() });
    else if (row.every((part) => typeof part === 'string')) unreadFields.push(row as string[]);
  }
  return { fields, unreadFields };
}

interface ProfileExtras {
  bot: boolean;
  birthday?: Birthday;
  fields: ProfileField[];
  /** Lines this app can't show. Kept when the others are saved. */
  unreadFields: string[][];
}

const parsed = new WeakMap<NostrEvent, ProfileExtras>();

/** Profile fields of NIP-24 that the common metadata type leaves out or loosens. */
export function profileExtras(event: NostrEvent | undefined): ProfileExtras {
  if (!event) return { bot: false, fields: [], unreadFields: [] };
  const known = parsed.get(event);
  if (known) return known;
  let extras: ProfileExtras = { bot: false, fields: [], unreadFields: [] };
  try {
    const content: unknown = JSON.parse(event.content);
    if (content && typeof content === 'object') {
      const { bot, birthday, fields } = content as Record<string, unknown>;
      extras = { bot: bot === true, birthday: readBirthday(birthday), ...readFields(fields) };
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

/** Whether it is this person's day, where the reader is. Someone born on February 29 has March 1 in other years. */
export function isBirthday({ month, day }: Birthday, now: Date): boolean {
  if (month === undefined || day === undefined) return false;
  const date = new Date(now.getFullYear(), month - 1, day);
  return date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
}
