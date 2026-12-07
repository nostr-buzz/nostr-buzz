import type { NostrEvent } from '@nostrify/nostrify';

/**
 * Zap splits (NIP-57, Appendix G): `["zap", <pubkey>, <relay>, <weight>]` tags on a post send its
 * zaps to those people instead of the author, each getting their weight's part of the amount.
 */

const HEX64 = /^[0-9a-f]{64}$/;
/** More people than this in one split means too many payments for one tap. */
export const MAX_SPLITS = 8;
/** The largest weight the composer offers for one person. */
export const MAX_WEIGHT = 10;

export interface ZapSplit {
  pubkey: string;
  /** Where the person's profile (and so their Lightning address) can be found. */
  relay?: string;
  weight: number;
}

export interface ZapShare extends ZapSplit {
  /** This person's part of each zap, from 0 to 1. */
  share: number;
}

/**
 * The people a post's zaps go to, and each one's part. Without weights everyone gets the same; with
 * some weights, a tag without one gets nothing. Empty when the post has no usable `zap` tags.
 */
export function parseZapSplits(event: Pick<NostrEvent, 'tags'>): ZapShare[] {
  const tags = event.tags.filter(([name, pubkey]) => name === 'zap' && HEX64.test(pubkey ?? ''));
  if (!tags.length) return [];
  const weighted = tags.some(tag => (tag[3] ?? '').trim() !== '');
  const byKey = new Map<string, ZapSplit>();
  for (const [, pubkey, relay, raw] of tags) {
    const weight = weighted ? Number(raw) : 1;
    if (!Number.isFinite(weight) || weight <= 0) continue;
    const known = byKey.get(pubkey);
    if (known) known.weight += weight;
    else byKey.set(pubkey, { pubkey, relay: relay && /^wss:\/\/[^\s]+$/i.test(relay) ? relay : undefined, weight });
  }
  const splits = [...byKey.values()].sort((a, b) => b.weight - a.weight).slice(0, MAX_SPLITS);
  return withShares(splits);
}

/** Each person's part of the whole, from their weight. */
export function withShares<T extends { weight: number }>(splits: readonly T[]): (T & { share: number })[] {
  const total = splits.reduce((sum, split) => sum + split.weight, 0);
  return total > 0 ? splits.map(split => ({ ...split, share: split.weight / total })) : [];
}

/** True when a zap on this post goes to anyone but its author alone. */
export function hasZapSplits(event: Pick<NostrEvent, 'pubkey' | 'tags'>): boolean {
  const splits = parseZapSplits(event);
  return splits.length > 0 && !(splits.length === 1 && splits[0].pubkey === event.pubkey);
}

/**
 * Whole sats for each person, adding up to exactly `total`: rounded down, then the sats left over go
 * to the largest remainders. Someone whose part rounds to nothing is left out.
 */
export function splitSats<T extends { share: number }>(total: number, shares: readonly T[]): (T & { sats: number })[] {
  if (!(total > 0) || !shares.length) return [];
  const exact = shares.map(item => total * item.share);
  const parts = shares.map((item, index) => ({ ...item, sats: Math.floor(exact[index]) }));
  let left = total - parts.reduce((sum, part) => sum + part.sats, 0);
  const order = shares.map((_, index) => index).sort((a, b) => (exact[b] - Math.floor(exact[b])) - (exact[a] - Math.floor(exact[a])) || a - b);
  for (const index of order) {
    if (left <= 0) break;
    parts[index].sats++;
    left--;
  }
  return parts.filter(part => part.sats > 0);
}

/** The tags for a new post that splits its zaps. */
export function zapSplitTags(splits: readonly Pick<ZapSplit, 'pubkey' | 'weight'>[], relay = ''): string[][] {
  return splits.filter(split => HEX64.test(split.pubkey) && split.weight > 0).slice(0, MAX_SPLITS)
    .map(split => ['zap', split.pubkey, relay, String(split.weight)]);
}

/** A split being set up for a new post: who, and each one's weight. */
export type SplitDraft = Pick<ZapSplit, 'pubkey' | 'weight'>[];

/** True when the split sends zaps anywhere but to the author alone, so it is worth adding to a post. */
export function meaningfulSplit(splits: SplitDraft, me: string | undefined): boolean {
  return splits.length > 0 && !(splits.length === 1 && splits[0].pubkey === me);
}
