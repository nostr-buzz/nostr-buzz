import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { nip19, verifyEvent } from 'nostr-tools';

import { mentionedPubkeys } from '@/lib/mentions';
import { ARTICLE_KIND, type Article, articleCoordinate, articlePathForCoordinate, articleRelayHints, latestArticles, parseArticle, parseArticleAddress } from '@/lib/social/articles';

/** Public posts: NIP-01 kind 1 notes, NIP-18 reposts, NIP-25 reactions, NIP-57 zap receipts. */
export const NOTE = 1;
export const REPOST = 6;
export const REACTION = 7;
export const GENERIC_REPOST = 16;
export const COMMENT = 1111;
export const ZAP_RECEIPT = 9735;

const HEX64 = /^[0-9a-f]{64}$/;

interface ArticlePointer { pubkey: string; identifier: string; relays: string[] }

function readAddress(tag: string[] | undefined): ArticlePointer | undefined {
  const address = parseArticleAddress(tag?.[1]);
  if (address) return { ...address, relays: articleRelayHints(tag?.[2] ? [tag[2]] : []) };
}

interface ArticleRepost {
  pubkey: string;
  address?: ArticlePointer;
  id?: string;
  embedded?: Article;
  relays: string[];
}

function readArticleRepost(event: NostrEvent): ArticleRepost | undefined {
  if (event.kind !== GENERIC_REPOST || event.tags.some(([k, v]) => k === 'k' && v !== String(ARTICLE_KIND))) return;
  const addresses = event.tags.filter(([k]) => k === 'a');
  const ids = event.tags.filter(([k]) => k === 'e');
  const address = readAddress(addresses[0]);
  const id = ids[0]?.[1];
  if (addresses.length > 1 || (addresses.length && !address) || ids.length > 1 || (ids.length && !HEX64.test(id))) return;
  let embedded: Article | undefined;
  if (event.content.trim()) {
    try {
      const original: NostrEvent = JSON.parse(event.content);
      if (original.kind !== ARTICLE_KIND || !verifyEvent(original)) return;
      embedded = parseArticle(original);
      if (!embedded || (id && id !== original.id) || (address && (address.pubkey !== original.pubkey || address.identifier !== embedded.identifier))) return;
    } catch { return; }
  }
  const pubkey = address?.pubkey ?? embedded?.event.pubkey ?? event.tags.find(([k]) => k === 'p')?.[1];
  if (!pubkey || !HEX64.test(pubkey) || event.tags.some(([k, v]) => k === 'p' && v !== pubkey)) return;
  if (ids[0]?.[3] && ids[0][3] !== pubkey) return;
  if (!address && !embedded && !(id && event.tags.some(([k, v]) => k === 'k' && v === String(ARTICLE_KIND)))) return;
  const relays = articleRelayHints([...(address?.relays ?? []), ...(ids[0]?.[2] ? [ids[0][2]] : [])]);
  return { pubkey, address, id: id ?? embedded?.event.id, embedded, relays };
}

// A signed envelope is immutable. Its embedded signature can otherwise be checked on every feed render.
const articleReposts = new WeakMap<NostrEvent, ArticleRepost | undefined>();
export function articleRepost(event: NostrEvent): ArticleRepost | undefined {
  if (event.kind !== GENERIC_REPOST) return;
  if (!articleReposts.has(event)) articleReposts.set(event, readArticleRepost(event));
  return articleReposts.get(event);
}

/** One REQ per feed chunk. Keep the author paired with its identifiers or immutable revision IDs. */
export function articleRepostFilters(targets: Iterable<ArticleRepost>): NostrFilter[] {
  const addresses = new Map<string, Set<string>>();
  const versions = new Map<string, Set<string>>();
  for (const target of targets) {
    const map = target.address ? addresses : versions;
    const value = target.address?.identifier ?? target.id;
    if (value === undefined || (!target.address && target.embedded)) continue;
    const values = map.get(target.pubkey) ?? new Set<string>();
    values.add(value);
    map.set(target.pubkey, values);
  }
  return [
    ...[...addresses.keys()].sort().map(author => {
      const identifiers = [...addresses.get(author)!].sort();
      return { kinds: [ARTICLE_KIND], authors: [author], '#d': identifiers, limit: identifiers.length };
    }),
    ...[...versions.keys()].sort().map(author => {
      const ids = [...versions.get(author)!].sort();
      return { kinds: [ARTICLE_KIND], authors: [author], ids, limit: ids.length };
    }),
  ];
}

export function resolveArticleReposts(targets: Map<string, ArticleRepost>, fetched: NostrEvent[]) {
  const originals = new Map<string, NostrEvent>();
  for (const { embedded } of targets.values()) if (embedded) originals.set(embedded.event.id, embedded.event);
  for (const event of fetched) if (event.kind === ARTICLE_KIND && verifyEvent(event)) originals.set(event.id, event);
  const byAddress = new Map(latestArticles([...originals.values()]).map(article => [articleCoordinate(article), article]));
  const resolved = new Map<string, Article>();
  for (const [repostId, target] of targets) {
    const version = target.id && originals.get(target.id);
    const article = target.address
      ? byAddress.get(`${ARTICLE_KIND}:${target.pubkey}:${target.address.identifier}`)
      : target.embedded ?? (version ? parseArticle(version) : undefined);
    if (article && article.event.pubkey === target.pubkey) resolved.set(repostId, { ...article, relays: target.relays });
  }
  return resolved;
}

/** Resolve engagement links only when the article author and recipient tags agree. */
export function articleNotificationPath(event: NostrEvent, owner: string): string | undefined {
  const tags = (key: string) => event.tags.filter(([k]) => k === key);
  let pointer: ArticlePointer | undefined;
  if (event.kind === GENERIC_REPOST) {
    const repost = articleRepost(event);
    if (!repost || repost.pubkey !== owner) return;
    const identifier = repost.address?.identifier ?? repost.embedded?.identifier;
    if (identifier !== undefined) pointer = { pubkey: owner, identifier, relays: repost.relays };
  } else if (event.kind === COMMENT) {
    const roots = tags('A');
    const parents = tags('a');
    if (roots.length > 1 || parents.length > 1 || tags('I').length || tags('E').length || !event.content.trim()) return;
    pointer = readAddress(roots[0] ?? parents[0]);
    if (!pointer || tags('K').some(([, kind]) => kind !== String(ARTICLE_KIND))
      || tags('P').some(([, key]) => key !== pointer?.pubkey)) return;
    if (parents.length && (parents[0][1] !== (roots[0] ?? parents[0])[1] || tags('k').some(([, kind]) => kind !== String(ARTICLE_KIND)))) return;
    const parentAuthor = tags('p')[0]?.[1];
    if (parents.length && parentAuthor && parentAuthor !== pointer.pubkey) return;
    if (pointer.pubkey !== owner && !(parentAuthor === owner && tags('k').some(([, kind]) => kind === String(COMMENT)))) return;
  } else if (event.kind === REACTION || event.kind === ZAP_RECEIPT) {
    const addresses = tags('a');
    if (addresses.length !== 1 || tags('k').some(([, kind]) => kind !== String(ARTICLE_KIND)) || tags('p').at(-1)?.[1] !== owner) return;
    return articlePathForCoordinate(addresses[0][1], owner, addresses[0][2] ? [addresses[0][2]] : []);
  }
  if (pointer) return articlePathForCoordinate(`${ARTICLE_KIND}:${pointer.pubkey}:${pointer.identifier}`, pointer.pubkey, pointer.relays);
}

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
  if (repost.kind !== REPOST || !repost.content.trim().startsWith('{')) return undefined;
  try {
    const inner = JSON.parse(repost.content) as NostrEvent;
    return inner && inner.kind === NOTE && inner.id === repostedId(repost) && verifyEvent(inner) ? inner : undefined;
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
export function postRoute(event: Pick<NostrEvent, 'id' | 'pubkey' | 'kind'>, relays: string[] = []): string {
  return `/${nip19.neventEncode({ id: event.id, author: event.pubkey, kind: event.kind, relays })}`;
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
