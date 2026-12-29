import { locale, t } from '@/lib/i18n';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { nip19, verifyEvent } from 'nostr-tools';

import { collectEmojiPacks, newerEmojiEvent, type EmojiPack } from '@/lib/emojiPacks';
import { mentionedPubkeys } from '@/lib/mentions';
import { ARTICLE_KIND, type Article, articleCoordinate, articleRelayHints, latestArticles, parseArticle } from '@/lib/social/articles';
import { isLibraryKind } from '@/lib/social/library';
import { FILE, THREAD, VOICE, VOICE_REPLY } from '@/lib/social/postKinds';
import { EMOJI_PACK_KIND, SOCIAL_REPOST_KINDS, notificationTarget, revisionAddress, socialAddress, verifiedSocialEvent, type SocialAddress } from '@/lib/social/notificationTarget';

/** Public posts: NIP-01 kind 1 notes, NIP-18 reposts, NIP-25 reactions, NIP-57 zap receipts. */
/** A public message to someone, outside any thread (NIP-A4). */
export const PUBLIC_MESSAGE = 24;
export const NOTE = 1;
export const REPOST = 6;
export const REACTION = 7;
export const GENERIC_REPOST = 16;
export const COMMENT = 1111;
export const ZAP_RECEIPT = 9735;

const HEX64 = /^[0-9a-f]{64}$/;

/** NIP-88 polls and NIP-75 goals, named here because their files build on this one. */
const POLL_KIND = 1068;
const GOAL_KIND = 9041;
/** NIP-68 pictures and NIP-71 videos, for the same reason. */
export const MEDIA_POSTS = [20, 21, 22];
/** Posts that are not plain notes: a repost of one is a generic repost (NIP-18, kind 16). */
const OTHER_POSTS: ReadonlySet<number> = new Set([POLL_KIND, GOAL_KIND, THREAD, VOICE, VOICE_REPLY, FILE, ...MEDIA_POSTS]);
/** What feeds draw as a post card. */
export const isPostKind = (kind: number): boolean => kind === NOTE || OTHER_POSTS.has(kind);
/** The `k` of generic reposts this app can show. */
export const GENERIC_REPOST_KINDS = [...SOCIAL_REPOST_KINDS, ...[...OTHER_POSTS].map(String)];

interface RepostPointer {
  pubkey: string;
  address?: SocialAddress;
  id?: string;
  relays: string[];
}

type GenericRepost = RepostPointer & (
  | { kind: typeof ARTICLE_KIND; embedded?: Article }
  | { kind: typeof EMOJI_PACK_KIND; embedded?: EmojiPack }
  | { kind: number; post: true; embedded?: { event: NostrEvent } }
);

const noBlocks: ReadonlySet<string> = new Set();
const packByEvent = new WeakMap<NostrEvent, { address: string; pack?: EmojiPack } | undefined>();

function packRevision(event: NostrEvent) {
  if (event.kind !== EMOJI_PACK_KIND || !verifiedSocialEvent(event)) return;
  if (!packByEvent.has(event)) {
    const identifiers = event.tags.filter(([key]) => key === 'd');
    const identifier = identifiers.length === 1 ? identifiers[0][1] : undefined;
    const address = identifier === undefined ? undefined : `${EMOJI_PACK_KIND}:${event.pubkey}:${identifier}`;
    packByEvent.set(event, address && socialAddress(address)
      ? { address, pack: collectEmojiPacks([event], noBlocks)[0] } : undefined);
  }
  return packByEvent.get(event);
}

export function feedPack(event: NostrEvent): EmojiPack | undefined {
  return packRevision(event)?.pack;
}

/** Choose the signed winner before discarding empty packs, so clearing a pack hides its old contents. */
export function latestFeedPacks(events: NostrEvent[], blocked: ReadonlySet<string> = noBlocks) {
  const latest = new Map<string, NostrEvent>();
  for (const event of events) {
    if (event.kind !== EMOJI_PACK_KIND || blocked.has(event.pubkey)) continue;
    const revision = packRevision(event);
    if (revision && newerEmojiEvent(event, latest.get(revision.address))) latest.set(revision.address, event);
  }
  return [...latest.values()].flatMap(event => feedPack(event) ?? []);
}

function readGenericRepost(event: NostrEvent): GenericRepost | undefined {
  if (!verifiedSocialEvent(event)) return;
  const addresses = event.tags.filter(([k]) => k === 'a');
  const ids = event.tags.filter(([k]) => k === 'e');
  const address = socialAddress(addresses[0]?.[1]);
  const id = ids[0]?.[1];
  if (addresses.length > 1 || (addresses.length && !address) || ids.length > 1 || (ids.length && !HEX64.test(id))) return;

  let original: NostrEvent | undefined;
  if (event.content.trim()) {
    try {
      const inner: NostrEvent = JSON.parse(event.content);
      if (!verifiedSocialEvent(inner) || (id && id !== inner.id)) return;
      original = inner;
    } catch { return; }
  }
  const pubkey = address?.pubkey ?? original?.pubkey ?? event.tags.find(([k]) => k === 'p')?.[1] ?? ids[0]?.[3];
  if (!pubkey || !HEX64.test(pubkey) || event.tags.some(([k, v]) => k === 'p' && v !== pubkey)) return;
  if ((ids[0]?.[3] && ids[0][3] !== pubkey) || (addresses[0]?.[3] && addresses[0][3] !== pubkey)) return;
  if (original && (original.pubkey !== pubkey || (address && original.tags.find(([k]) => k === 'd')?.[1] !== address.identifier))) return;
  if (!address && !original && !id) return;
  const kind = address?.kind ?? original?.kind ?? Number(event.tags.find(([k]) => k === 'k')?.[1]);
  if ((original && original.kind !== kind) || event.tags.some(([k, v]) => k === 'k' && v !== String(kind))) return;
  const relays = articleRelayHints([addresses[0]?.[2], ids[0]?.[2]].filter(Boolean));
  const pointer = { pubkey, address, id: id ?? original?.id, relays };
  if (kind === ARTICLE_KIND) {
    const embedded = original && parseArticle(original);
    if (!original || embedded) return { ...pointer, kind, embedded };
  } else if (kind === EMOJI_PACK_KIND) {
    const embedded = original && feedPack(original);
    if (!original || embedded) return { ...pointer, kind, embedded };
  } else if (OTHER_POSTS.has(kind) && !address && pointer.id) {
    return { ...pointer, kind, post: true, embedded: original && { event: original } };
  }
}

// A signed envelope is immutable. Verify and parse its embedded event once per object.
const reposts = new WeakMap<NostrEvent, GenericRepost | undefined>();
export function genericRepost(event: NostrEvent) {
  if (event.kind !== GENERIC_REPOST) return;
  if (!reposts.has(event)) reposts.set(event, readGenericRepost(event));
  return reposts.get(event);
}

export function articleRepost(event: NostrEvent) {
  const target = genericRepost(event);
  if (target?.kind === ARTICLE_KIND && !('post' in target)) return target;
}

/** Batch by both kind and author to keep opaque d tags and immutable revision IDs scoped. */
export function genericRepostFilters(targets: Iterable<GenericRepost>): NostrFilter[] {
  const groups = new Map<string, { kind: number; author: string; field: '#d' | 'ids'; values: Set<string> }>();
  for (const target of targets) {
    const value = target.address?.identifier ?? target.id;
    if (value === undefined || (!target.address && target.embedded)) continue;
    const field = target.address ? '#d' : 'ids';
    const key = [target.kind, target.pubkey, field].join(':');
    const group = groups.get(key) ?? { kind: target.kind, author: target.pubkey, field, values: new Set<string>() };
    group.values.add(value);
    groups.set(key, group);
  }
  return [...groups.keys()].sort().map(key => {
    const { kind, author, field, values } = groups.get(key)!;
    const filter: NostrFilter = { kinds: [kind], authors: [author], limit: values.size };
    filter[field] = [...values].sort();
    return filter;
  });
}

export function resolveGenericReposts(targets: Map<string, GenericRepost>, fetched: NostrEvent[], blocked: ReadonlySet<string>) {
  const originals = new Map<string, NostrEvent>();
  for (const { embedded } of targets.values()) if (embedded) originals.set(embedded.event.id, embedded.event);
  for (const event of fetched) {
    if ((event.kind === ARTICLE_KIND || event.kind === EMOJI_PACK_KIND || OTHER_POSTS.has(event.kind)) && verifiedSocialEvent(event)) originals.set(event.id, event);
  }
  const events = [...originals.values()];
  const latestArticlesByAddress = new Map(latestArticles(events).map(article => [articleCoordinate(article), article]));
  const latestPacks = new Map(latestFeedPacks(events, blocked).map(pack => [pack.address, pack]));
  const articles = new Map<string, Article>();
  const packs = new Map<string, EmojiPack>();
  const posts = new Map<string, NostrEvent>();
  for (const [repostId, target] of targets) {
    if (blocked.has(target.pubkey)) continue;
    const version = target.id ? originals.get(target.id) : undefined;
    // A coordinate can have newer revisions, but a known e tag must belong to that coordinate.
    if (version && (version.pubkey !== target.pubkey || version.kind !== target.kind ||
      (target.address && version.tags.find(([name]) => name === 'd')?.[1] !== target.address.identifier))) continue;
    const address = target.address && `${target.kind}:${target.pubkey}:${target.address.identifier}`;
    if ('post' in target) {
      if (version) posts.set(repostId, version);
    } else if (target.kind === ARTICLE_KIND) {
      const article = address ? latestArticlesByAddress.get(address) : target.embedded ?? (version && parseArticle(version));
      if (article) articles.set(repostId, { ...article, relays: target.relays });
    } else {
      const pack = address ? latestPacks.get(address) : target.embedded ?? (version && feedPack(version));
      if (pack) packs.set(repostId, pack);
    }
  }
  return { articles, packs, posts };
}

/** Link engagements to their addressable root only when the recipient and target tags agree. */
export function engagementTarget(event: NostrEvent, owner: string) {
  const tags = (key: string) => event.tags.filter(([k]) => k === key);
  if (event.kind === GENERIC_REPOST) {
    const repost = genericRepost(event);
    if (!repost || repost.pubkey !== owner) return;
    const address = repost.address ?? (repost.embedded && revisionAddress(repost.embedded.event));
    if (address) return notificationTarget(address, repost.relays);
  } else if (event.kind === COMMENT) {
    const roots = tags('A');
    const parents = tags('a');
    if (roots.length > 1 || parents.length > 1 || tags('I').length || tags('E').length || !event.content.trim()) return;
    const root = roots[0] ?? parents[0];
    const address = socialAddress(root?.[1]);
    if (!address || tags('K').some(([, kind]) => kind !== String(address.kind))
      || tags('P').some(([, key]) => key !== address.pubkey)) return;
    if (parents.length && (parents[0][1] !== root[1] || tags('k').some(([, kind]) => kind !== String(address.kind)))) return;
    const parentAuthor = tags('p')[0]?.[1];
    if (parents.length && parentAuthor && parentAuthor !== address.pubkey) return;
    if (address.pubkey !== owner && !(parentAuthor === owner && tags('k').some(([, kind]) => kind === String(COMMENT)))) return;
    if (address.kind === EMOJI_PACK_KIND) {
      const parent = tags('e');
      if (!verifiedSocialEvent(event) || roots.length !== 1 || tags('K').length !== 1 || tags('P').length !== 1 ||
        tags('k').length !== 1 || tags('i').length || parent.length > 1 || (parent.length && !HEX64.test(parent[0][1]))) return;
      if (!parentAuthor || !HEX64.test(parentAuthor)) return;
      if (!parents.length && (tags('k')[0][1] !== String(COMMENT) || !parent.length)) return;
      if (parent[0]?.[3] && parent[0][3] !== parentAuthor) return;
    }
    return notificationTarget(address, root[2] ? [root[2]] : []);
  } else if (event.kind === REACTION || event.kind === ZAP_RECEIPT) {
    const addresses = tags('a');
    const address = socialAddress(addresses[0]?.[1]);
    if (addresses.length !== 1 || !address || address.pubkey !== owner || tags('k').some(([, kind]) => kind !== String(address.kind)) ||
      tags('p').at(-1)?.[1] !== owner) return;
    if (address.kind === EMOJI_PACK_KIND) {
      const reference = tags('e').at(-1);
      if (!verifiedSocialEvent(event) || (addresses[0][3] && addresses[0][3] !== owner) ||
        (reference && (!HEX64.test(reference[1]) || (reference[3] && reference[3] !== owner)))) return;
    }
    return notificationTarget(address, addresses[0][2] ? [addresses[0][2]] : []);
  }
}

/** Where a reply sits in its thread (NIP-10, with the older positional form as a fallback). */
export function replyInfo(event: NostrEvent): { rootId?: string; parentId?: string } {
  // A Library item stands on its own: its `e` tags name files, versions or earlier work.
  if (isLibraryKind(event.kind)) return {};
  const eTags = event.tags.filter(([name, value]) => name === 'e' && value && HEX64.test(value));
  if (eTags.length === 0) return {};
  if (event.kind === COMMENT || event.kind === VOICE_REPLY) {
    // NIP-22: capitals name the root, small letters what it answers.
    const root = event.tags.find(([name, value]) => name === 'E' && value && HEX64.test(value))?.[1];
    if (root) return { rootId: root, parentId: eTags[0][1] };
  }
  const root = eTags.find((tag) => tag[3] === 'root');
  const reply = eTags.find((tag) => tag[3] === 'reply');
  if (root || reply) return { rootId: (root ?? reply)?.[1], parentId: (reply ?? root)?.[1] };
  // Deprecated positional form: first = root, last = the post being replied to. Mentions-only tags don't count.
  const positional = eTags.filter((tag) => tag[3] !== 'mention');
  if (positional.length === 0) return {};
  return { rootId: positional[0][1], parentId: positional.at(-1)?.[1] };
}

/** Someone's profile (kind 0) as comments name it: what is written there is their wall. */
export const wallAddress = (pubkey: string): string => `0:${pubkey}:`;

/** Tags of a new post on someone's wall (NIP-22). */
export function wallTags(pubkey: string): string[][] {
  const address = wallAddress(pubkey);
  return [['A', address], ['K', '0'], ['P', pubkey], ['a', address], ['k', '0'], ['p', pubkey]];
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
  return [...tags, ...replySubject(parent)];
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

/** What a plain post is about (NIP-14). */
export function postSubject(event: Pick<NostrEvent, 'kind' | 'tags'>): string {
  return event.kind === NOTE ? (event.tags.find(([name, value]) => name === 'subject' && value)?.[1] ?? '').trim().slice(0, 200) : '';
}

/** A reply keeps the subject of what it answers, marked once. */
function replySubject(parent: NostrEvent): string[][] {
  const subject = postSubject(parent);
  return subject ? [['subject', /^re:/i.test(subject) ? subject : `Re: ${subject}`]] : [];
}

/** NIP-36: posts marked sensitive are folded until the reader opens them. */
export function contentWarning(event: NostrEvent): string | undefined {
  const tag = event.tags.find(([name]) => name === 'content-warning');
  if (tag) return tag[1] || t('Sensitive content');
  // The same said as a label on the post itself (NIP-32).
  const label = event.tags.find(([name, , space]) => name === 'l' && space === 'content-warning');
  return label ? label[1] || t('Sensitive content') : undefined;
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

const compact = new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 });

/** "7", "1.2K", "3M", in the app's language and digits. */
export function compactCount(value: number): string {
  return compact.format(value);
}

/** Where a hashtag's posts are shown. */
export const topicRoute = (topic: string) => `/social/explore?q=${encodeURIComponent('#' + topic)}`;

export interface TrendingTopic {
  topic: string;
  /** People who used it: one account posting it many times counts once. */
  people: number;
}

/** Hashtags that are machine output, not topics: numbers, hex codes, `_internal` ones. */
const NOT_A_TOPIC = /^(?:\d+|[0-9a-f]{12,}|_.*)$/;

/**
 * Hashtags in these posts, most people first. Only top-level posts count: spam rings reply
 * under other posts with the same few hashtags from hundreds of new accounts.
 */
export function trendingTopics(events: NostrEvent[]): TrendingTopic[] {
  const authors = new Map<string, Set<string>>();
  for (const event of events) {
    if (isReply(event)) continue;
    for (const [key, value] of event.tags) {
      const topic = key === 't' ? value?.toLowerCase() : undefined;
      if (!topic || !/^[\p{L}\p{M}\p{N}_-]{1,64}$/u.test(topic) || NOT_A_TOPIC.test(topic)) continue;
      const people = authors.get(topic) ?? new Set<string>();
      people.add(event.pubkey);
      authors.set(topic, people);
    }
  }
  return [...authors].map(([topic, people]) => ({ topic, people: people.size }))
    .sort((a, b) => b.people - a.people || a.topic.localeCompare(b.topic));
}

/**
 * How a hashtag did over time: the recent posts, oldest first, in `parts` groups of equal size, and how
 * many of each group have it. Relays send far more of the newest posts, so spans of time would always rise.
 */
export function topicActivity(events: readonly NostrEvent[], topic: string, parts: number): number[] {
  const posts = events.filter(event => !isReply(event)).sort((a, b) => a.created_at - b.created_at);
  const counts = new Array<number>(parts).fill(0);
  posts.forEach((event, index) => {
    if (event.tags.some(([key, value]) => key === 't' && value?.toLowerCase() === topic)) counts[Math.floor((index * parts) / posts.length)]++;
  });
  return counts;
}

/** A post's text, with the old way of naming someone or something by the number of its tag, `#[0]` (NIP-08), as today's links. */
export function postText(event: Pick<NostrEvent, 'content' | 'tags'>): string {
  if (!event.content.includes('#[')) return event.content;
  return event.content.replace(/#\[(\d{1,4})\]/g, (written, index: string) => {
    const [name, value = ''] = event.tags[Number(index)] ?? [];
    if (!HEX64.test(value)) return written;
    return name === 'p' ? `nostr:${nip19.npubEncode(value)}` : name === 'e' ? `nostr:${nip19.noteEncode(value)}` : written;
  });
}
