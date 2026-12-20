/**
 * The prize of a game: an amount in sats its maker names at the start (a `prize` tag on the
 * start event). At the end the losing side is asked to zap it to the winners. Nothing enforces
 * it: paying is up to the losers.
 */
import type { NostrEvent } from '@nostrify/nostrify';

export const PRIZE_MAX = 1_000_000;
/** Amounts offered when a game is made. */
export const PRIZE_CHOICES = [0, 21, 100, 500, 1000];

/** A whole amount within bounds, or 0 for anything else. */
export function prizeAmount(value: unknown): number {
  const sats = typeof value === 'string' && /^\d{1,7}$/.test(value) ? Number(value) : typeof value === 'number' ? value : 0;
  return Number.isInteger(sats) && sats > 0 && sats <= PRIZE_MAX ? sats : 0;
}

/** The start event's template with the prize on it (unchanged when there is none). */
export function withPrize<T extends Pick<NostrEvent, 'tags'>>(template: T, sats: number): T {
  const prize = prizeAmount(sats);
  return prize ? { ...template, tags: [...template.tags, ['prize', String(prize)]] } : template;
}

/** The prize a game was started with, in sats (0 when it has none). */
export function prizeOf(start: Pick<NostrEvent, 'tags'> | undefined): number {
  return prizeAmount(start?.tags.find((tag) => tag[0] === 'prize')?.[1]);
}

/**
 * What one loser sends to one winner so that the losing side pays the prize together: the prize
 * split among the losers, each part split among the winners (rounded up, at least 1).
 */
export function prizeShare(prize: number, losers: number, winners: number): number {
  return prize && losers > 0 && winners > 0 ? Math.max(1, Math.ceil(prize / losers / winners)) : 0;
}
