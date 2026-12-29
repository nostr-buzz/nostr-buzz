import type { NostrEvent } from '@nostrify/nostrify';

/** Days in a row with something posted (kind 13473). */
export const STREAK = 13473;
/** A day and a half between posts still counts as every day. */
export const STREAK_GAP = 129_600;

/** What counts as posting: notes, replies, pictures, videos, voice, articles, music, events and other things one makes. */
export const STREAK_KINDS: readonly number[] = [
  1, 20, 21, 22, 1068, 1111, 1222, 1244, 1617, 1621, 3367, 9802, 30009, 30023, 30054, 30402, 30617, 30817,
  31922, 31923, 33863, 34139, 34236, 36767, 36787, 37516, 37849,
];

export interface Streak { start: number; end: number }

export function readStreak(event: NostrEvent | null | undefined): Streak | undefined {
  if (event?.kind !== STREAK) return;
  const number = (name: string) => {
    const value = event.tags.find(([key]) => key === name)?.[1];
    return value && /^\d{1,11}$/.test(value) ? Number(value) : undefined;
  };
  const start = number('start');
  const end = number('end');
  return start !== undefined && end !== undefined && start <= end ? { start, end } : undefined;
}

export const streakLives = ({ end }: Streak, now: number): boolean => now - end <= STREAK_GAP && end <= now + 600;
export const streakDays = ({ start, end }: Streak): number => Math.max(1, Math.ceil((end - start) / 86_400));

/** The streak that ends with the newest of these times, joined to the one known before when they touch. */
export function streakFrom(times: readonly number[], before?: Streak): Streak | undefined {
  const sorted = [...times].sort((a, b) => b - a);
  if (!sorted.length) return before;
  const streak: Streak = { start: sorted[0], end: sorted[0] };
  for (const time of sorted) {
    if (streak.start - time > STREAK_GAP) break;
    streak.start = time;
  }
  if (!before) return streak;
  if (before.start > streak.end + STREAK_GAP) return before;
  if (before.end + STREAK_GAP < streak.start) return streak;
  return { start: Math.min(before.start, streak.start), end: Math.max(before.end, streak.end) };
}

export const streakTags = ({ start, end }: Streak): string[][] => [['start', String(start)], ['end', String(end)], ['alt', 'Posting streak']];
