import { isGroupJoin } from '@/lib/groups/groups';
import { type ChatMessage, type Conversation, DM_KIND } from '@/lib/dm/types';
import { isTimerMessage } from '@/lib/dm/disappearing';
import { formatClock } from '@/lib/format';
import { tf } from '@/lib/i18n';

/**
 * Slow mode: a pause between one member's messages in a busy group. Admins don't wait.
 *
 * The sender's own app keeps the pause. Receivers show whatever arrives: a message's time is
 * written by its author and can come late, so hiding by it would lose honest messages.
 */
export const SLOW_OPTIONS = [
  { seconds: 0, label: 'Off' },
  { seconds: 10, label: '10 seconds' },
  { seconds: 30, label: '30 seconds' },
  { seconds: 60, label: '1 minute' },
  { seconds: 5 * 60, label: '5 minutes' },
  { seconds: 15 * 60, label: '15 minutes' },
  { seconds: 60 * 60, label: '1 hour' },
] as const;
export const MAX_SLOW = 60 * 60;

/** The option nearest to a pause another app may have set. */
export function slowLabel(seconds: number): string {
  return SLOW_OPTIONS.reduce((best, option) => (Math.abs(option.seconds - seconds) < Math.abs(best.seconds - seconds) ? option : best)).label;
}

/** When `me` last wrote here (0 = never), deleted messages too. `list` is oldest first. */
export function lastPostAt(list: readonly ChatMessage[], me: string): number {
  for (let index = list.length - 1; index >= 0; index--) {
    const message = list[index];
    if (message.pubkey !== me || (message.kind !== DM_KIND.chat && message.kind !== DM_KIND.file)) continue;
    if (message.status !== 'failed' && !isGroupJoin(message) && !isTimerMessage(message)) return message.created_at;
  }
  return 0;
}

/** Seconds until the current user may write in this chat again; 0 = now. */
export function slowWait(conversation: Conversation | undefined, now: number): number {
  const pause = conversation?.group?.slowForMe ?? 0;
  if (!pause || !conversation?.lastPostAt) return 0;
  // A clock that runs ahead never makes the wait longer than the pause.
  return Math.max(0, Math.min(pause, conversation.lastPostAt + pause - now));
}

/** Refused by slow mode: nothing was sent. */
export class SlowModeError extends Error {
  constructor(seconds: number) {
    super(tf('Slow mode: wait {time}.', { time: formatClock(seconds) }));
  }
}
