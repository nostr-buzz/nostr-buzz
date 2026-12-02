import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

import { type Article, ARTICLE_KIND, articleCoordinate } from '@/lib/social/articles';
import { articleRepost } from '@/lib/social/notes';
import { parseSocialZapReceipt } from '@/lib/social/zapNotification';

const articleKind = String(ARTICLE_KIND);
const hex = /^[0-9a-f]{64}$/;
const last = (event: NostrEvent, name: string) => event.tags.filter(tag => tag[0] === name).at(-1)?.[1];

// Reject ambiguous singleton tags, even when one of their values would match the filter.
function single(event: NostrEvent, name: string) {
  const tags = event.tags.filter(tag => tag[0] === name);
  return tags.length > 1 ? null : tags[0]?.[1];
}

export function articleActivityFilters(article: Article): NostrFilter[] {
  const address = articleCoordinate(article);
  return [
    { kinds: [7, 16, 9735], '#a': [address], limit: 500 },
    { kinds: [7, 16, 9735], '#e': [article.event.id], limit: 500 },
    { kinds: [1111], '#A': [address], limit: 300 },
    { kinds: [1], '#q': [address], limit: 200 },
    // Relays can retain different revisions. Only the author's own d-tagged events
    // can establish which older event IDs belong to this coordinate.
    { kinds: [ARTICLE_KIND], authors: [article.event.pubkey], '#d': [article.identifier], limit: 8 },
  ];
}

export function articleTargetTags(article: Article, hint: string) {
  const { pubkey, id } = article.event;
  return [['e', id, hint, pubkey], ['a', articleCoordinate(article), hint], ['p', pubkey, hint], ['k', articleKind]];
}

export function articleCommentTags(article: Article, hint: string) {
  return [
    ['A', articleCoordinate(article), hint], ['K', articleKind], ['P', article.event.pubkey, hint],
    ...articleTargetTags(article, hint),
  ];
}

function matchesTarget(event: NostrEvent, article: Article, address: string, revisions: ReadonlySet<string>) {
  const coordinate = single(event, 'a');
  const id = last(event, 'e');
  const kind = single(event, 'k');
  const recipient = last(event, 'p');
  return !!id && hex.test(id) && (coordinate === undefined ? revisions.has(id) : coordinate === address)
    && (kind === undefined || kind === articleKind) && (recipient === undefined || recipient === article.event.pubkey);
}

function isArticleComment(event: NostrEvent, article: Article, address: string) {
  if (!event.content.trim() || single(event, 'A') !== address || single(event, 'K') !== articleKind ||
      single(event, 'P') !== article.event.pubkey || event.tags.some(tag => tag[0] === 'E' || tag[0] === 'I')) return false;
  const parentKind = single(event, 'k');
  const parentAuthors = event.tags.filter(([name]) => name === 'p').map(([, key]) => key);
  const parentId = single(event, 'e');
  if (event.tags.some(([name]) => name === 'i')) return false;
  if (parentKind === '1111') return parentAuthors.some(key => hex.test(key)) && !!parentId && hex.test(parentId) && single(event, 'a') === undefined;
  return parentKind === articleKind && parentAuthors.includes(article.event.pubkey) && single(event, 'a') === address
    && (parentId === undefined || (!!parentId && hex.test(parentId)));
}

export function articleReceiptVerifier(owner: string, issuers: readonly string[], blocked: ReadonlySet<string>) {
  const verified = new WeakMap<NostrEvent, ReturnType<typeof parseSocialZapReceipt>>();
  return (event: NostrEvent) => {
    if (!issuers.includes(event.pubkey)) return;
    if (!verified.has(event)) verified.set(event, parseSocialZapReceipt(event, owner, issuers, blocked));
    return verified.get(event);
  };
}

export function articleStats(article: Article, revisions: ReadonlySet<string>, events: readonly NostrEvent[], viewer: string | undefined,
  blocked: ReadonlySet<string>, readZap: ReturnType<typeof articleReceiptVerifier>) {
  const address = articleCoordinate(article);
  const likes = new Set<string>();
  const reposts = new Set<string>();
  const myLikes: NostrEvent[] = [];
  const incomingLikeIds: string[] = [];
  const myReposts: NostrEvent[] = [];
  const reactions: NostrEvent[] = [];
  const comments: NostrEvent[] = [];
  const payments = new Map<string, NonNullable<ReturnType<typeof parseSocialZapReceipt>>>();
  let quotes = 0;
  for (const event of events) {
    if (blocked.has(event.pubkey)) continue;
    if (event.kind === 1111) {
      if (isArticleComment(event, article, address)) comments.push(event);
    } else if (event.kind === 1) {
      if (event.tags.some(([name, value]) => name === 'q' && value === address)) quotes++;
    } else if (event.kind === 9735) {
      // NIP-57 permits coordinate-only zaps. The parser checks both signatures,
      // request/receipt target agreement, provider authorization and invoice commitment.
      const coordinate = single(event, 'a');
      if (coordinate === undefined ? !revisions.has(single(event, 'e') ?? '') : coordinate !== address) continue;
      const zap = readZap(event);
      if (!zap?.verified || payments.has(zap.paymentHash)) continue;
      payments.set(zap.paymentHash, zap);
    } else if (event.kind === 16) {
      const repost = articleRepost(event);
      if (repost?.pubkey !== article.event.pubkey) continue;
      if (repost.address ? repost.address.identifier === article.identifier : repost.id && revisions.has(repost.id)) {
        reposts.add(event.pubkey);
        if (event.pubkey === viewer) myReposts.push(event);
      }
    } else if (event.kind === 7 && matchesTarget(event, article, address, revisions)) {
      if (['', '+'].includes(event.content.trim())) {
        likes.add(event.pubkey);
        if (event.pubkey === viewer) myLikes.push(event);
        else if (viewer === article.event.pubkey) incomingLikeIds.push(event.id);
      } else if (event.content.trim() !== '-') reactions.push(event);
    }
  }
  const zaps = [...payments.values()];
  return {
    likes: likes.size, incomingLikeIds, myLikes, myReposts, reposts: reposts.size, reposted: !!viewer && reposts.has(viewer), quotes, comments, reactions,
    zaps, zapped: !!viewer && zaps.some(zap => zap.actor === viewer),
  };
}
