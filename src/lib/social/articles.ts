import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { normalizeRelayUrl, sanitizeUrl } from '@/lib/sanitize';

export const ARTICLE_KIND = 30023;
const HEX_KEY = /^[0-9a-f]{64}$/;
const utf8 = new TextEncoder();

export interface Article {
  event: NostrEvent;
  identifier: string;
  title: string;
  summary: string;
  image?: string;
  topics: string[];
  publishedAt: number;
  minutes: number;
}

export function validArticleAuthor(pubkey: string): boolean {
  return HEX_KEY.test(pubkey);
}

/** A NIP-19 TLV holds at most 255 bytes. The d tag is opaque, including whitespace. */
export function validArticleIdentifier(value: string): boolean {
  return value.length <= 255 && utf8.encode(value).length <= 255;
}

/** Only use bounded, secure public relay hints from an untrusted naddr. */
export function articleRelayHints(hints: readonly string[]): string[] {
  const relays = new Set<string>();
  for (const value of hints) {
    if (value.length > 255) continue;
    const normalized = normalizeRelayUrl(value);
    if (!normalized || normalized.length > 255) continue;
    const url = new URL(normalized);
    const host = url.hostname.replace(/\.$/, '');
    if (url.protocol !== 'wss:' || url.username || url.password || !host.includes('.')
      || /^[\d.]+$/.test(host) || host.includes(':') || /\.(?:localhost|internal|local|lan|home\.arpa)$/.test(host)) continue;
    relays.add(normalized);
    if (relays.size === 4) break;
  }
  return [...relays];
}

export function articleRoute(article: Article, relays: readonly string[] = []): string {
  return `/${nip19.naddrEncode({
    kind: ARTICLE_KIND, pubkey: article.event.pubkey, identifier: article.identifier, relays: articleRelayHints(relays),
  })}`;
}

function validTimestamp(seconds: number): boolean {
  return Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 8.64e12;
}

/** NIP-23 metadata is optional. Only the first d tag defines the address. */
export function parseArticle(event: NostrEvent): Article | undefined {
  if (event.kind !== ARTICLE_KIND || !validArticleAuthor(event.pubkey) || !validTimestamp(event.created_at)) return;
  const tag = (name: string) => event.tags.find(([key]) => key === name)?.[1];
  const identifier = tag('d');
  if (identifier === undefined || !validArticleIdentifier(identifier)) return;
  const published = tag('published_at');
  const timestamp = published && /^\d+$/.test(published) ? Number(published) : NaN;
  const topics = new Set<string>();
  for (const [name, value] of event.tags) {
    if (name !== 't') continue;
    const topic = value?.trim().replace(/^#/, '').toLowerCase();
    if (topic) topics.add(topic);
  }
  const words = event.content.match(/\S+/gu)?.length ?? 0;
  return {
    event,
    identifier,
    title: tag('title')?.trim() || 'Untitled article',
    summary: tag('summary')?.trim() ?? '',
    image: sanitizeUrl(tag('image')),
    topics: [...topics],
    publishedAt: validTimestamp(timestamp) ? timestamp : event.created_at,
    minutes: Math.max(1, Math.ceil(words / 220)),
  };
}

export function articleCoordinate(article: Article): string {
  return `${ARTICLE_KIND}:${article.event.pubkey}:${article.identifier}`;
}

export function latestArticles(events: readonly NostrEvent[], author?: string, identifier?: string): Article[] {
  const latest = new Map<string, Article>();
  for (const event of events) {
    if (author !== undefined && event.pubkey !== author) continue;
    const article = parseArticle(event);
    if (!article || (identifier !== undefined && article.identifier !== identifier)) continue;
    const key = articleCoordinate(article);
    const previous = latest.get(key)?.event;
    if (!previous || event.created_at > previous.created_at || (event.created_at === previous.created_at && event.id < previous.id)) {
      latest.set(key, article);
    }
  }
  return [...latest.values()].sort((a, b) => b.publishedAt - a.publishedAt || a.event.id.localeCompare(b.event.id));
}
