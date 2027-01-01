/**
 * Polls in chats and groups. The poll is an ordinary encrypted text message that other apps show
 * as a readable list; votes are the chat's own encrypted reactions with the option's keycap emoji,
 * so voting adds no messages and other apps still show who picked what.
 *
 *   📊 Where shall we eat?
 *   1️⃣ Pizza
 *   2️⃣ Sushi
 *   buzz-poll-v1:single
 *
 * The last line can go on with `:end=<unix seconds>` and, for a quiz, `:quiz=<code of the right answer>`.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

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
  /** When voting stops, in seconds. */
  endsAt?: number;
  /** A quiz: the place of the right answer. Everyone answers once. */
  right?: number;
}

const oneLine = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max).trim();

/** Keeps the right answer from being read at a glance in apps that show the text. It is not a secret. */
const answerCode = (question: string, option: string, index: number) =>
  bytesToHex(sha256(utf8ToBytes(`${index}\n${question}\n${option}`))).slice(0, 16);

export function chatPollText(poll: ChatPoll): string {
  const question = oneLine(poll.question, QUESTION_MAX);
  const options = poll.options.map((option) => oneLine(option, OPTION_MAX)).filter(Boolean).slice(0, MAX_POLL_OPTIONS);
  const quiz = poll.right !== undefined && options[poll.right] !== undefined ? `:quiz=${answerCode(question, options[poll.right], poll.right)}` : '';
  const end = poll.endsAt ? `:end=${Math.floor(poll.endsAt)}` : '';
  return [`📊 ${question}`, ...options.map((option, index) => `${POLL_KEYS[index]} ${option}`), `buzz-poll-v1:${poll.multi && !quiz ? 'multi' : 'single'}${end}${quiz}`].join('\n');
}

/** The poll as people read it, without its last line, which is for apps. */
export const pollPlainText = (poll: ChatPoll) =>
  [`📊 ${poll.question}`, ...poll.options.map((option, index) => `${POLL_KEYS[index]} ${option}`)].join('\n');

export function parseChatPoll(content: string): ChatPoll | undefined {
  if (content.length > 2000 || !content.startsWith('📊 ')) return undefined;
  const lines = content.split('\n');
  const last = /^buzz-poll-v1:(single|multi)(?::end=(\d{1,11}))?(?::quiz=([0-9a-f]{16}))?$/.exec(lines[lines.length - 1] ?? '');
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
  const poll: ChatPoll = { question: question.slice(0, QUESTION_MAX), options, multi: last[1] === 'multi' };
  if (last[2]) poll.endsAt = Number(last[2]);
  if (last[3]) {
    const right = options.findIndex((option, index) => answerCode(poll.question, option, index) === last[3]);
    if (poll.multi || right < 0) return undefined;
    poll.right = right;
  }
  return poll;
}

export const chatPollEnded = (poll: ChatPoll, now: number) => poll.endsAt !== undefined && now >= poll.endsAt;

export const isPollKey = (emoji: string) => (POLL_KEYS as readonly string[]).includes(emoji);

/**
 * Why a reaction can't change the votes of a poll, also from the reaction picker: votes stay as they were
 * when it closed, and a quiz takes one answer for good,
 * and none from who asked it (`own`), who knows the right one. Keycaps that are no answer of it are only reactions.
 */
export function voteLock(content: string, emoji: string, groups: readonly ReactionGroup[] | undefined, own: boolean, now: number): 'ended' | 'own' | 'answered' | undefined {
  const poll = parseChatPoll(content);
  const isAnswer = (key: string) => !!poll && (POLL_KEYS as readonly string[]).slice(0, poll.options.length).includes(key);
  if (!poll || !isAnswer(emoji)) return undefined;
  if (chatPollEnded(poll, now)) return 'ended';
  if (poll.right === undefined) return undefined;
  if (own) return 'own';
  return groups?.some((group) => group.mine && isAnswer(group.emoji)) ? 'answered' : undefined;
}

export interface PollResults {
  /** Voters per option. */
  counts: number[];
  /** Options the user voted for. */
  mine: number[];
  /** Everyone who voted. */
  voters: number;
}

/**
 * Counts from the poll message's reactions. Votes after the closing time don't count. With one
 * answer, a voter's latest pick counts; in a quiz, the first.
 */
export function pollResults(groups: readonly ReactionGroup[] | undefined, poll: ChatPoll): PollResults {
  const picks = new Map<string, { index: number; at: number }[]>();
  let me: string | undefined;
  for (const group of groups ?? []) {
    const index = POLL_KEYS.indexOf(group.emoji as (typeof POLL_KEYS)[number]);
    if (index < 0 || index >= poll.options.length) continue;
    if (group.mine) me = group.mine.pubkey;
    for (const pubkey of group.pubkeys) {
      const at = group.times[pubkey] ?? 0;
      if (!chatPollEnded(poll, at)) picks.set(pubkey, [...(picks.get(pubkey) ?? []), { index, at }]);
    }
  }
  const counts = poll.options.map(() => 0);
  let mine: number[] = [];
  for (const [pubkey, chosen] of picks) {
    chosen.sort((a, b) => a.at - b.at);
    const counted = (poll.multi ? chosen : poll.right !== undefined ? chosen.slice(0, 1) : chosen.slice(-1)).map((pick) => pick.index);
    for (const index of counted) counts[index]++;
    if (pubkey === me) mine = counted;
  }
  return { counts, mine, voters: picks.size };
}
