/** Highlights (NIP-84): words someone marked in an article, maybe with a note of their own. */
import type { NostrEvent } from '@nostrify/nostrify';

import { type Article, articleCoordinate } from '@/lib/social/articles';

export const HIGHLIGHT = 9802;
/** Longer selections are not highlights but copies. */
export const MAX_HIGHLIGHT = 1500;
const MAX_CONTEXT = 1500;

export interface Highlight {
  event: NostrEvent;
  author: string;
  text: string;
  context?: string;
  comment?: string;
}

/** Spaces and line breaks as one space, for comparing text however it was laid out. */
export function normalizeHighlight(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** A highlight of the article at `coordinate`, or undefined. */
export function parseHighlight(event: NostrEvent, coordinate: string): Highlight | undefined {
  if (event.kind !== HIGHLIGHT || !event.tags.some(([name, value]) => name === 'a' && value === coordinate)) return undefined;
  const text = event.content.trim();
  if (!text || text.length > MAX_HIGHLIGHT * 2) return undefined;
  const tag = (name: string) => event.tags.find(([key]) => key === name)?.[1]?.trim() || undefined;
  return { event, author: event.pubkey, text, context: tag('context')?.slice(0, MAX_CONTEXT * 2), comment: tag('comment')?.slice(0, 2000) };
}

export function highlightTags(article: Article, text: string, { context, comment, relay }: { context?: string; comment?: string; relay?: string } = {}): string[][] {
  const quote = normalizeHighlight(text);
  const around = context && normalizeHighlight(context);
  return [
    ['a', articleCoordinate(article), ...(relay ? [relay] : [])],
    ['e', article.event.id, ...(relay ? [relay] : [])],
    ['p', article.event.pubkey, '', 'author'],
    ...(around && around !== quote && around.length <= MAX_CONTEXT ? [['context', around]] : []),
    ...(comment?.trim() ? [['comment', comment.trim()]] : []),
    ['alt', `Highlight: "${quote.length > 80 ? `${quote.slice(0, 79)}…` : quote}"`],
  ];
}

export interface HighlightGroup {
  /** As first highlighted. */
  text: string;
  context?: string;
  /** Newest first. */
  highlights: Highlight[];
}

/** The same words highlighted by several people make one entry, most highlighted first. */
export function groupHighlights(highlights: Highlight[]): HighlightGroup[] {
  const groups = new Map<string, HighlightGroup>();
  for (const highlight of [...highlights].sort((a, b) => b.event.created_at - a.event.created_at)) {
    const key = normalizeHighlight(highlight.text).toLowerCase();
    const group = groups.get(key);
    if (group) group.highlights.push(highlight);
    else groups.set(key, { text: highlight.text, context: highlight.context, highlights: [highlight] });
  }
  return [...groups.values()].sort((a, b) => b.highlights.length - a.highlights.length
    || b.highlights[0].event.created_at - a.highlights[0].event.created_at);
}
