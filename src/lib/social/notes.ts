import type { NostrEvent } from '@nostrify/nostrify';
import { nip19, verifyEvent } from 'nostr-tools';

import { mentionedPubkeys } from '@/lib/mentions';

/** Public posts: NIP-01 kind 1 notes, NIP-18 reposts, NIP-25 reactions, NIP-57 zap receipts. */
export const NOTE = 1;
export const REPOST = 6;
export const REACTION = 7;
export const ZAP_RECEIPT = 9735;

const HEX64 = /^[0-9a-f]{64}$/;

/** Where a reply sits in its thread (NIP-10, with the older positional form as a fallback). */
export function replyInfo(event: NostrEvent): { rootId?: string; parentId?: string } {
  const eTags = event.tags.filter(([name, value]) => name === 'e' && value && HEX64.test(value));
  if (eTags.length === 0) return {};
  const root = eTags.find((tag) => tag[3] === 'root');
  const reply = eTags.find((tag) => tag[3] === 'reply');
  if (root || reply) return { rootId: (root ?? reply)?.[1], parentId: (reply ?? root)?.[1] };
  // Deprecated positional form: first = root, last = the post being replied to. Mentions-only tags don't count.
  const positional = eTags.filter((tag) => tag[3] !== 'mention');
  if (positional.length === 0) return {};
  return { rootId: positional[0][1], parentId: positional.at(-1)?.[1] };
}

export const isReply = (event: NostrEvent): boolean => event.kind === NOTE && replyInfo(event).parentId !== undefined;

/** Tags for a reply to `parent` (NIP-10 marked form): root, reply, and everyone in the conversation. */
export function replyTags(parent: NostrEvent, me: string): string[][] {
  const { rootId } = replyInfo(parent);
  const root = rootId ?? parent.id;
  const tags: string[][] = [['e', root, '', 'root']];
  if (root !== parent.id) tags.push(['e', parent.id, '', 'reply']);
  const people = new Set([parent.pubkey, ...parent.tags.filter(([name, value]) => name === 'p' && value && HEX64.test(value)).map(([, value]) => value)]);
  people.delete(me);
  for (const pubkey of people) tags.push(['p', pubkey]);
  return tags;
}

/** The post inside a repost, if it is included and its signature checks out. */
export function repostedEvent(repost: NostrEvent): NostrEvent | undefined {
  if (!repost.content.trim().startsWith('{')) return undefined;
  try {
    const inner = JSON.parse(repost.content) as NostrEvent;
    return inner && inner.kind === NOTE && verifyEvent(inner) ? inner : undefined;
  } catch {
    return undefined;
  }
}

export function repostedId(repost: NostrEvent): string | undefined {
  return repost.tags.find(([name, value]) => name === 'e' && value && HEX64.test(value))?.[1];
}

/** The post a reaction or zap receipt is about. */
export function targetId(event: NostrEvent): string | undefined {
  return [...event.tags].reverse().find(([name, value]) => name === 'e' && value && HEX64.test(value))?.[1];
}

/** `t` tags for #hashtags and `p` tags for nostr:npub mentions in a new post. */
export function contentTags(content: string): string[][] {
  const tags: string[][] = [];
  const hashtags = new Set<string>();
  for (const match of content.matchAll(/(?:^|\s)#([\p{L}\p{N}_]{1,64})/gu)) hashtags.add(match[1].toLowerCase());
  for (const hashtag of hashtags) tags.push(['t', hashtag]);
  for (const pubkey of mentionedPubkeys(content)) tags.push(['p', pubkey]);
  return tags;
}

/** NIP-36: posts marked sensitive are folded until the reader opens them. */
export function contentWarning(event: NostrEvent): string | undefined {
  const tag = event.tags.find(([name]) => name === 'content-warning');
  return tag ? tag[1] || 'Sensitive content' : undefined;
}

const LATIN = /[A-Za-z]/;
/** Greek, Cyrillic, Armenian and Cherokee letters that look like Latin ones. */
const LOOKALIKE = /[\u0370-\u03FF\u0400-\u04FF\u0530-\u058F\u13A0-\u13FF]/;

/**
 * Scam bots hide words from filters by mixing look-alike letters from other alphabets into Latin
 * words ("SՕlana wАllet frЕe"). Real text almost never mixes alphabets inside one word.
 */
export function looksLikeSpam(content: string): boolean {
  let mixed = 0;
  for (const word of content.split(/\s+/)) {
    if (word.length > 2 && LATIN.test(word) && LOOKALIKE.test(word) && ++mixed >= 2) return true;
  }
  return false;
}

const LINK = /https?:\/\/\S+/i;
const SCAM_WORDS =
  /\b(?:airdrop|giveaway|eligible|presale|whitelist|claim (?:your|now|it)|verify (?:your )?wallet|connect (?:your )?wallet|free (?:sol|eth|btc|usdt|crypto|tokens?)|max \d+ claim)\b/i;

/**
 * Probable spam from someone the user doesn't follow: look-alike letters, or a link together with
 * the usual crypto-scam wording. People the user trusts are never filtered.
 */
export function isProbablySpam(event: Pick<NostrEvent, 'pubkey' | 'content'>, trusted?: ReadonlySet<string>): boolean {
  if (trusted?.has(event.pubkey)) return false;
  if (looksLikeSpam(event.content)) return true;
  return LINK.test(event.content) && SCAM_WORDS.test(event.content);
}

/** Link to a post (`/nevent1…`), with the author so the thread page can find it on their relays. */
export function postRoute(event: Pick<NostrEvent, 'id' | 'pubkey' | 'kind'>): string {
  return `/${nip19.neventEncode({ id: event.id, author: event.pubkey, kind: event.kind })}`;
}

export function shareUrl(event: Pick<NostrEvent, 'id' | 'pubkey' | 'kind'>): string {
  return `${window.location.origin}${postRoute(event)}`;
}

/** "now", "5m", "3h", "2d", then "Nov 3" (and the year when it isn't this year), like X. */
export function timeAgo(seconds: number, now = Date.now() / 1000): string {
  const age = Math.max(0, now - seconds);
  if (age < 60) return 'now';
  if (age < 3600) return `${Math.floor(age / 60)}m`;
  if (age < 86_400) return `${Math.floor(age / 3600)}h`;
  if (age < 7 * 86_400) return `${Math.floor(age / 86_400)}d`;
  const date = new Date(seconds * 1000);
  const sameYear = date.getFullYear() === new Date(now * 1000).getFullYear();
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

export function compactCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}K`;
  return String(value);
}

export function recentTopics(events: NostrEvent[]) {
  const counts = new Map<string, number>();
  for (const event of events) {
    const topics = new Set<string>();
    for (const [key, value] of event.tags) {
      if (key === 't' && value && /^[\p{L}\p{M}\p{N}_-]{1,64}$/u.test(value)) topics.add(value.toLowerCase());
    }
    for (const topic of topics) counts.set(topic, (counts.get(topic) ?? 0) + 1);
  }
  return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || a.localeCompare(b));
}
