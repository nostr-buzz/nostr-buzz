/**
 * Insights: how a person's posts did over the last days, for their eyes. Built like Wrapped,
 * from public activity only (their posts, and the reactions, reposts, replies and zaps that
 * name them), so it shows nothing a relay would not show anyone.
 */
import type { NostrEvent } from '@nostrify/nostrify';

import { GENERIC_REPOST, isReply, NOTE, REACTION, replyInfo, REPOST, repostedId, targetId } from '@/lib/social/notes';
import { parseSocialZapReceipt } from '@/lib/social/zapNotification';

export const INSIGHT_PERIODS = [7, 30, 90] as const;
export type InsightPeriod = typeof INSIGHT_PERIODS[number];

export interface PostStats {
  likes: number;
  reposts: number;
  replies: number;
  zaps: number;
  sats: number;
}

export interface TopPost {
  event: NostrEvent;
  stats: PostStats;
}

/** Zaps in one day (or one week, for long periods), from `start` (unix seconds, local midnight). */
export interface InsightBucket {
  start: number;
  sats: number;
  zaps: number;
}

export interface Insights {
  since: number;
  until: number;
  /** What they published in the period. */
  posts: number;
  replies: number;
  /** What came back in the period, on any of their posts. */
  totals: PostStats;
  /** Their posts from the period that did best, best first. */
  top: TopPost[];
  buckets: InsightBucket[];
  /** 1 when each bucket is a day, 7 when a week. */
  bucketDays: number;
}

export interface InsightsInput {
  me: string;
  days: InsightPeriod;
  now: Date;
  /** Their kind 1 notes. */
  notes: readonly NostrEvent[];
  /** Reactions, reposts and replies that name them. */
  engagement: readonly NostrEvent[];
  /** Zap receipts naming them as the one paid. */
  zaps: readonly NostrEvent[];
  /** Who signs receipts for their wallet: when known, only receipts it signed count. */
  issuers: readonly string[];
  blocked?: ReadonlySet<string>;
}

/** The period's local-midnight starts: one per day, or per week past a month. */
function bucketStarts(days: InsightPeriod, now: Date): { starts: number[]; step: number } {
  const step = days > 30 ? 7 : 1;
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  const starts: number[] = [];
  for (let offset = 0; offset < days; offset += step) {
    // Built from the date, so a daylight-saving change does not shift the days.
    starts.push(Math.floor(new Date(first.getFullYear(), first.getMonth(), first.getDate() + offset).getTime() / 1000));
  }
  return { starts, step };
}

/** The period's first second (local midnight, `days - 1` days ago) and now. */
export function insightsWindow(days: InsightPeriod, now = new Date()) {
  return { since: bucketStarts(days, now).starts[0], until: Math.floor(now.getTime() / 1000) };
}

const empty = (): PostStats => ({ likes: 0, reposts: 0, replies: 0, zaps: 0, sats: 0 });
const score = (stats: PostStats) => stats.likes + 2 * (stats.reposts + stats.replies) + 3 * stats.zaps;

/** Let the page breathe between batches of signature checks. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function computeInsights(input: InsightsInput): Promise<Insights> {
  const { me, days, now, blocked, issuers } = input;
  const { starts, step } = bucketStarts(days, now);
  const since = starts[0];
  const until = Math.floor(now.getTime() / 1000);
  const inPeriod = (event: NostrEvent) => event.created_at >= since && event.created_at <= until;
  const fromOthers = (event: NostrEvent) => event.pubkey !== me && !blocked?.has(event.pubkey) && inPeriod(event);

  let posts = 0;
  let replies = 0;
  const mine = new Map<string, { event: NostrEvent; stats: PostStats }>();
  for (const note of input.notes) {
    if (note.kind !== NOTE || note.pubkey !== me || !inPeriod(note) || mine.has(note.id)) continue;
    mine.set(note.id, { event: note, stats: empty() });
    if (isReply(note)) replies++;
    else posts++;
  }
  const on = (id: string | undefined) => (id ? mine.get(id)?.stats : undefined);

  const totals = empty();
  const seen = new Set<string>();
  for (const event of input.engagement) {
    if (seen.has(event.id) || !fromOthers(event)) continue;
    seen.add(event.id);
    if (event.kind === REACTION) {
      // NIP-25: the last `p` is the author of what was liked. Only likes on notes count.
      const kind = event.tags.find(([name]) => name === 'k')?.[1];
      if (event.content.trim() === '-' || event.tags.findLast(([name]) => name === 'p')?.[1] !== me || (kind && kind !== String(NOTE))) continue;
      totals.likes++;
      const stats = on(targetId(event));
      if (stats) stats.likes++;
    } else if (event.kind === REPOST || event.kind === GENERIC_REPOST) {
      if (event.kind === GENERIC_REPOST && event.tags.find(([name]) => name === 'k')?.[1] !== String(NOTE)) continue;
      if (!event.tags.some(([name, value]) => name === 'p' && value === me)) continue;
      totals.reposts++;
      const stats = on(repostedId(event));
      if (stats) stats.reposts++;
    } else if (event.kind === NOTE && isReply(event)) {
      // A reply to one of theirs: the parent is a post from the period, or its tag names them.
      const parent = replyInfo(event).parentId;
      const tag = event.tags.find(([name, value]) => name === 'e' && value === parent);
      if (!parent || (!mine.has(parent) && tag?.[4] !== me)) continue;
      totals.replies++;
      const stats = on(parent);
      if (stats) stats.replies++;
    }
  }

  const buckets: InsightBucket[] = starts.map((start) => ({ start, sats: 0, zaps: 0 }));
  const paid = new Set<string>();
  let checked = 0;
  for (const receipt of input.zaps) {
    if (++checked % 100 === 0) await pause();
    if (!inPeriod(receipt)) continue;
    const zap = parseSocialZapReceipt(receipt, me, issuers, blocked);
    if (!zap || (issuers.length && !zap.verified) || paid.has(zap.paymentHash) || (!zap.anonymous && zap.actor === me)) continue;
    paid.add(zap.paymentHash);
    totals.zaps++;
    totals.sats += zap.sats;
    const bucket = buckets.findLast((item) => item.start <= receipt.created_at);
    if (bucket) {
      bucket.zaps++;
      bucket.sats += zap.sats;
    }
    const stats = on(zap.targetId);
    if (stats) {
      stats.zaps++;
      stats.sats += zap.sats;
    }
  }

  const whole = (stats: PostStats): PostStats => ({ ...stats, sats: Math.floor(stats.sats) });
  const top = [...mine.values()]
    .filter(({ stats }) => score(stats) > 0)
    .sort((a, b) => score(b.stats) - score(a.stats) || b.stats.sats - a.stats.sats || b.event.created_at - a.event.created_at)
    .slice(0, 5)
    .map(({ event, stats }) => ({ event, stats: whole(stats) }));

  return {
    since,
    until,
    posts,
    replies,
    totals: whole(totals),
    top,
    buckets: buckets.map((bucket) => ({ ...bucket, sats: Math.floor(bucket.sats) })),
    bucketDays: step,
  };
}
