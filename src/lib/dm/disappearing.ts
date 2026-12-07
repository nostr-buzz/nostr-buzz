import { DM_KIND, type Rumor } from './types';

/**
 * Disappearing messages (NIP-40 `expiration`).
 *
 * A chat's timer is set by a normal kind 14 message tagged `["t", "buzz-disappearing"]` with
 * `["ttl", "<seconds>"]` (0 = off). Its text says what changed, so other clients show something
 * sensible. The newest such message, from anyone in the chat, decides the timer: both people and
 * all their devices agree without any extra state.
 *
 * While a timer is on, every message sent gets `["expiration", created_at + ttl]` on the rumor and
 * on its gift wrap, so relays drop it too. Clients hide and forget expired messages.
 */
export const TIMER_TAG = 'buzz-disappearing';

export const TIMER_OPTIONS = [
  { seconds: 0, label: 'Off' },
  { seconds: 5 * 60, label: '5 minutes' },
  { seconds: 60 * 60, label: '1 hour' },
  { seconds: 8 * 60 * 60, label: '8 hours' },
  { seconds: 24 * 60 * 60, label: '1 day' },
  { seconds: 7 * 24 * 60 * 60, label: '1 week' },
  { seconds: 28 * 24 * 60 * 60, label: '4 weeks' },
] as const;

export function timerLabel(seconds: number): string {
  const known = TIMER_OPTIONS.find((option) => option.seconds === seconds);
  if (known) return known.label;
  if (seconds % (24 * 60 * 60) === 0) return `${seconds / (24 * 60 * 60)} days`;
  if (seconds % (60 * 60) === 0) return `${seconds / (60 * 60)} hours`;
  return `${Math.round(seconds / 60)} min`;
}

export function isTimerMessage(message: Pick<Rumor, 'kind' | 'tags'>): boolean {
  return message.kind === DM_KIND.chat && message.tags.some(([name, value]) => name === 't' && value === TIMER_TAG);
}

/** The timer a timer message sets, in seconds (0 = off). */
export function timerSeconds(message: Pick<Rumor, 'tags'>): number {
  const value = Number(message.tags.find(([name]) => name === 'ttl')?.[1]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function timerMessage(seconds: number): { content: string; tags: string[][] } {
  return {
    content: seconds > 0 ? `⏱ Disappearing messages: ${timerLabel(seconds)}` : '⏱ Disappearing messages off',
    tags: [
      ['t', TIMER_TAG],
      ['ttl', String(seconds)],
    ],
  };
}

/** NIP-40 expiration (unix seconds) of a message, if it has one. */
export function expirationOf(message: Pick<Rumor, 'tags'>): number | undefined {
  const value = Number(message.tags.find(([name]) => name === 'expiration')?.[1]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

export function isExpired(message: Pick<Rumor, 'tags'>, now: number): boolean {
  const expiration = expirationOf(message);
  return expiration !== undefined && expiration <= now;
}
