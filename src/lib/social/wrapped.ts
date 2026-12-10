/**
 * Wrapped: a person's year on Nostr, from what they published and the zaps around them.
 * Only public activity counts (posts, reactions, reposts, zaps): private messages stay private,
 * since the result is made to be shared.
 */
import type { NostrEvent } from '@nostrify/nostrify';

import { isReply, NOTE, REACTION, REPOST } from '@/lib/social/notes';
import { parseSocialZapReceipt } from '@/lib/social/zapNotification';

const HEX64 = /^[0-9a-f]{64}$/;

/** The year's first and last second (unix seconds, UTC). */
export function wrappedWindow(year: number) {
  return { since: Math.floor(Date.UTC(year, 0, 1) / 1000), until: Math.floor(Date.UTC(year + 1, 0, 1) / 1000) - 1 };
}

/** The year Wrapped looks back on now: offered in December and January, otherwise none. */
export function wrappedSeason(now = new Date()): number | undefined {
  if (now.getMonth() === 11) return now.getFullYear();
  if (now.getMonth() === 0) return now.getFullYear() - 1;
  return undefined;
}

export interface WrappedStats {
  year: number;
  /** Posts that start a conversation. */
  posts: number;
  replies: number;
  /** The month (0 to 11) with the most posts and replies. */
  busiestMonth?: number;
  likes: number;
  received: { zaps: number; sats: number; biggest?: { sats: number; from?: string } };
  sent: { zaps: number; sats: number };
  /** The people they engaged with most, closest first. */
  friends: string[];
  emoji?: { emoji: string; count: number };
}

export interface WrappedInput {
  me: string;
  year: number;
  /** Their kind 1 notes. */
  notes: readonly NostrEvent[];
  /** Their reactions and reposts. */
  reactions: readonly NostrEvent[];
  /** Zap receipts naming them as the one paid. */
  received: readonly NostrEvent[];
  /** Zap receipts naming them as the payer. */
  sent: readonly NostrEvent[];
  /** Who signs receipts for their wallet: when known, only receipts it signed count. */
  issuer?: string;
  blocked?: ReadonlySet<string>;
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;
const PICTOGRAPH = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
/** Pictographs that read as punctuation, not as an emoji someone chose. */
const NOT_EMOJI = /^[©®™‼⁉#*0-9]/u;

/** The emoji in a text, one per character as people see it (skin tones and flags kept whole). */
export function emojisIn(text: string): string[] {
  if (!graphemes) return [];
  const found: string[] = [];
  for (const { segment } of graphemes.segment(text.replace(/(?:https?:\/\/|nostr:)\S+/gi, ' '))) {
    if (PICTOGRAPH.test(segment) && !NOT_EMOJI.test(segment)) found.push(segment);
  }
  return found;
}

/** Let the page breathe between batches of signature checks. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function computeWrapped(input: WrappedInput): Promise<WrappedStats> {
  const { me, year, blocked } = input;
  const { since, until } = wrappedWindow(year);
  const inYear = (event: NostrEvent) => event.created_at >= since && event.created_at <= until;
  const score = new Map<string, number>();
  const bump = (pubkey: string | undefined, points: number) => {
    if (!pubkey || pubkey === me || !HEX64.test(pubkey) || blocked?.has(pubkey)) return;
    score.set(pubkey, (score.get(pubkey) ?? 0) + points);
  };
  const emoji = new Map<string, number>();
  const countEmoji = (value: string) => emoji.set(value, (emoji.get(value) ?? 0) + 1);

  let posts = 0;
  let replies = 0;
  const months = new Array<number>(12).fill(0);
  for (const note of new Map(input.notes.map((event) => [event.id, event])).values()) {
    if (note.kind !== NOTE || note.pubkey !== me || !inYear(note)) continue;
    months[new Date(note.created_at * 1000).getMonth()]++;
    if (isReply(note)) {
      replies++;
      bump(note.tags.find(([name]) => name === 'p')?.[1], 3);
    } else {
      posts++;
      for (const [name, pubkey] of note.tags) if (name === 'p') bump(pubkey, 2);
    }
    for (const value of emojisIn(note.content)) countEmoji(value);
  }

  let likes = 0;
  for (const event of new Map(input.reactions.map((item) => [item.id, item])).values()) {
    if (event.pubkey !== me || !inYear(event)) continue;
    // NIP-25: the last `p` is the author of what was reacted to.
    const author = event.tags.findLast(([name]) => name === 'p')?.[1];
    if (event.kind === REPOST) bump(author, 2);
    if (event.kind !== REACTION) continue;
    likes++;
    bump(author, 1);
    const content = event.content.trim();
    if (content && content !== '+' && content !== '-' && !content.startsWith(':')) {
      const [first] = emojisIn(content);
      if (first) countEmoji(first);
    }
  }

  const received = { zaps: 0, sats: 0 } as WrappedStats['received'];
  const paid = new Set<string>();
  let checked = 0;
  for (const receipt of input.received) {
    if (++checked % 100 === 0) await pause();
    if (!inYear(receipt)) continue;
    const zap = parseSocialZapReceipt(receipt, me, input.issuer ? [input.issuer] : [], blocked);
    if (!zap || (input.issuer && !zap.verified) || paid.has(zap.paymentHash)) continue;
    paid.add(zap.paymentHash);
    received.zaps++;
    received.sats += zap.sats;
    if (!received.biggest || zap.sats > received.biggest.sats) received.biggest = { sats: zap.sats, ...(zap.actor && { from: zap.actor }) };
    if (!zap.anonymous) bump(zap.actor, 2);
  }

  const sent = { zaps: 0, sats: 0 };
  for (const receipt of input.sent) {
    if (++checked % 100 === 0) await pause();
    const recipient = receipt.tags.find(([name]) => name === 'p')?.[1];
    if (!recipient || !inYear(receipt)) continue;
    // Their own signed zap request inside the receipt, with an invoice committed to it.
    const zap = parseSocialZapReceipt(receipt, recipient, []);
    if (!zap || zap.anonymous || zap.actor !== me || paid.has(zap.paymentHash)) continue;
    paid.add(zap.paymentHash);
    sent.zaps++;
    sent.sats += zap.sats;
    bump(recipient, 4);
  }

  const busiest = Math.max(...months);
  const [favourite] = [...emoji].sort((a, b) => b[1] - a[1]);
  return {
    year,
    posts,
    replies,
    ...(busiest > 0 && { busiestMonth: months.indexOf(busiest) }),
    likes,
    received: { ...received, sats: Math.floor(received.sats) },
    sent: { ...sent, sats: Math.floor(sent.sats) },
    friends: [...score].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([pubkey]) => pubkey),
    ...(favourite && { emoji: { emoji: favourite[0], count: favourite[1] } }),
  };
}
