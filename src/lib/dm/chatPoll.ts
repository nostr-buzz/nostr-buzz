/**
 * Polls in chats and groups. The poll is an ordinary encrypted text message that other apps show
 * as a readable list; votes are the chat's own encrypted reactions with the option's keycap emoji,
 * so voting adds no messages and other apps still show who picked what.
 *
 *   📊 Where shall we eat?
 *   1️⃣ Pizza
 *   2️⃣ Sushi
 *   buzz-poll-v1:single
 */
import type { ReactionGroup } from './types';

export const POLL_KEYS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'] as const;
export const MAX_POLL_OPTIONS = POLL_KEYS.length;
const QUESTION_MAX = 200;
const OPTION_MAX = 80;

export interface ChatPoll {
  question: string;
  options: string[];
  /** More than one answer allowed. */
  multi: boolean;
}

const oneLine = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);

export function chatPollText(poll: ChatPoll): string {
  const options = poll.options.map((option) => oneLine(option, OPTION_MAX)).filter(Boolean).slice(0, MAX_POLL_OPTIONS);
  return [`📊 ${oneLine(poll.question, QUESTION_MAX)}`, ...options.map((option, index) => `${POLL_KEYS[index]} ${option}`), `buzz-poll-v1:${poll.multi ? 'multi' : 'single'}`].join('\n');
}

export function parseChatPoll(content: string): ChatPoll | undefined {
  if (content.length > 2000 || !content.startsWith('📊 ')) return undefined;
  const lines = content.split('\n');
  const last = /^buzz-poll-v1:(single|multi)$/.exec(lines[lines.length - 1] ?? '');
  if (!last) return undefined;
  const question = lines[0].slice('📊 '.length).trim();
  const rows = lines.slice(1, -1);
  if (!question || rows.length < 2 || rows.length > MAX_POLL_OPTIONS) return undefined;
  const options: string[] = [];
  for (const [index, row] of rows.entries()) {
    const prefix = `${POLL_KEYS[index]} `;
    if (!row.startsWith(prefix)) return undefined;
    const option = row.slice(prefix.length).trim();
    if (!option) return undefined;
    options.push(option.slice(0, OPTION_MAX));
  }
  return { question: question.slice(0, QUESTION_MAX), options, multi: last[1] === 'multi' };
}

export const isPollKey = (emoji: string) => (POLL_KEYS as readonly string[]).includes(emoji);

export interface PollResults {
  /** Voters per option. */
  counts: number[];
  /** Options the user voted for. */
  mine: number[];
  /** Everyone who voted. */
  voters: number;
}

/** Counts from the poll message's reactions; in a one-answer poll, one pick per voter counts. */
export function pollResults(groups: readonly ReactionGroup[] | undefined, poll: ChatPoll): PollResults {
  const picks = new Map<string, number[]>();
  const mine: number[] = [];
  for (const group of groups ?? []) {
    const index = POLL_KEYS.indexOf(group.emoji as (typeof POLL_KEYS)[number]);
    if (index < 0 || index >= poll.options.length) continue;
    if (group.mine) mine.push(index);
    for (const pubkey of group.pubkeys) picks.set(pubkey, [...(picks.get(pubkey) ?? []), index]);
  }
  const counts = poll.options.map(() => 0);
  for (const chosen of picks.values()) {
    for (const index of poll.multi ? chosen : chosen.slice(-1)) counts[index]++;
  }
  return { counts, mine: poll.multi ? mine : mine.slice(-1), voters: picks.size };
}
