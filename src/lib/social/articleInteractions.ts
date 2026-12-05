import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

import { type AddressableTarget, addressableCoordinate } from '@/lib/social/articles';
import { genericRepost } from '@/lib/social/notes';
import { parseSocialZapReceipt } from '@/lib/social/zapNotification';

const hex = /^[0-9a-f]{64}$/;
const last = (event: NostrEvent, name: string) => event.tags.filter(tag => tag[0] === name).at(-1)?.[1];

// Reject ambiguous singleton tags, even when one of their values would match the filter.
function single(event: NostrEvent, name: string) {
  const tags = event.tags.filter(tag => tag[0] === name);
  if (!tags.length) return undefined;
  return tags.length === 1 ? tags[0][1] ?? null : null;
}

export function revisionActivityFilters(ids: string[]): NostrFilter[] {
  return [
    { kinds: [7, 16, 9735], '#e': ids, limit: 500 },
    { kinds: [1111], '#E': ids, limit: 300 },
    { kinds: [1], '#q': ids, limit: 200 },
  ];
}

export function addressableActivityFilters(target: AddressableTarget): NostrFilter[] {
  const { event, identifier } = target;
  const address = addressableCoordinate(target);
  return [
    { kinds: [7, 16, 9735], '#a': [address], limit: 500 },
    { kinds: [1111], '#A': [address], limit: 300 },
    { kinds: [1], '#q': [address], limit: 200 },
    ...revisionActivityFilters([event.id]),
    // Different relays may still have different signed revisions of the same coordinate.
    { kinds: [event.kind], authors: [event.pubkey], '#d': [identifier], limit: 8 },
  ];
}

export function targetTags(target: AddressableTarget, hint: string) {
  const { kind, pubkey, id } = target.event;
  return [['e', id, hint, pubkey], ['a', addressableCoordinate(target), hint], ['p', pubkey, hint], ['k', String(kind)]];
}

export function commentTags(target: AddressableTarget, hint: string) {
  return [
    ['A', addressableCoordinate(target), hint], ['K', String(target.event.kind)], ['P', target.event.pubkey, hint],
    ...targetTags(target, hint),
  ];
}

function matchesReaction(event: NostrEvent, target: AddressableTarget, address: string, revisions: ReadonlySet<string>) {
  const coordinate = single(event, 'a');
  const id = last(event, 'e');
  const kind = single(event, 'k');
  const recipient = last(event, 'p');
  return !!id && hex.test(id) && (coordinate === undefined ? revisions.has(id) : coordinate === address)
    && (kind === undefined || kind === String(target.event.kind)) && (recipient === undefined || recipient === target.event.pubkey);
}

function isTargetComment(event: NostrEvent, target: AddressableTarget, address: string, revisions: ReadonlySet<string>) {
  const kind = String(target.event.kind);
  const root = single(event, 'A');
  const rootId = single(event, 'E');
  if (!event.content.trim() || single(event, 'K') !== kind || single(event, 'P') !== target.event.pubkey ||
      (root === undefined ? !revisions.has(rootId ?? '') : root !== address || rootId !== undefined) ||
      event.tags.some(([name]) => name === 'I' || name === 'i')) return false;
  const parentKind = single(event, 'k');
  const parentAuthors = event.tags.filter(([name]) => name === 'p').map(([, key]) => key);
  const parentId = single(event, 'e');
  const parent = single(event, 'a');
  if (parentKind === '1111') return parentAuthors.some(key => hex.test(key)) && !!parentId && hex.test(parentId) && parent === undefined;
  return parentKind === kind && parentAuthors.includes(target.event.pubkey)
    && (parent === undefined ? revisions.has(parentId ?? '') : parent === address && (parentId === undefined || !!parentId && hex.test(parentId)));
}

function isTargetRepost(event: NostrEvent, target: AddressableTarget, revisions: ReadonlySet<string>) {
  const repost = genericRepost(event);
  if (!repost || repost.kind !== target.event.kind || repost.pubkey !== target.event.pubkey) return false;
  if (repost.address) return repost.address.identifier === target.identifier;
  if (repost.embedded) return repost.embedded.event.tags.find(([name]) => name === 'd')?.[1] === target.identifier;
  return !!repost.id && revisions.has(repost.id);
}

export function receiptVerifier(owner: string, issuers: readonly string[], blocked: ReadonlySet<string>) {
  const verified = new WeakMap<NostrEvent, ReturnType<typeof parseSocialZapReceipt>>();
  return (event: NostrEvent) => {
    if (!issuers.includes(event.pubkey)) return;
    if (!verified.has(event)) verified.set(event, parseSocialZapReceipt(event, owner, issuers, blocked));
    return verified.get(event);
  };
}

export function addressableStats(target: AddressableTarget, revisions: ReadonlySet<string>, events: readonly NostrEvent[], viewer: string | undefined,
  blocked: ReadonlySet<string>, readZap: ReturnType<typeof receiptVerifier>) {
  const address = addressableCoordinate(target);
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
      if (isTargetComment(event, target, address, revisions)) comments.push(event);
    } else if (event.kind === 1) {
      if (event.tags.some(([name, value]) => name === 'q' && (value === address || revisions.has(value)))) quotes++;
    } else if (event.kind === 9735) {
      // NIP-57 permits coordinate-only zaps. The parser checks both signatures,
      // request/receipt target agreement, provider authorization and invoice commitment.
      const coordinate = single(event, 'a');
      if (coordinate === undefined ? !revisions.has(single(event, 'e') ?? '') : coordinate !== address) continue;
      const kind = single(event, 'k');
      if (kind !== undefined && kind !== String(target.event.kind)) continue;
      const zap = readZap(event);
      if (!zap?.verified || payments.has(zap.paymentHash)) continue;
      payments.set(zap.paymentHash, zap);
    } else if (event.kind === 16) {
      if (isTargetRepost(event, target, revisions)) {
        reposts.add(event.pubkey);
        if (event.pubkey === viewer) myReposts.push(event);
      }
    } else if (event.kind === 7 && matchesReaction(event, target, address, revisions)) {
      if (['', '+'].includes(event.content.trim())) {
        likes.add(event.pubkey);
        if (event.pubkey === viewer) myLikes.push(event);
        else if (viewer === target.event.pubkey) incomingLikeIds.push(event.id);
      } else if (event.content.trim() !== '-') reactions.push(event);
    }
  }
  const zaps = [...payments.values()];
  return {
    likes: likes.size, incomingLikeIds, myLikes, myReposts, reposts: reposts.size, reposted: !!viewer && reposts.has(viewer), quotes, comments, reactions,
    zaps, zapped: !!viewer && zaps.some(zap => zap.actor === viewer),
  };
}

// Preserve the article helpers for existing consumers.
export { addressableActivityFilters as articleActivityFilters, commentTags as articleCommentTags, receiptVerifier as articleReceiptVerifier,
  addressableStats as articleStats, targetTags as articleTargetTags };
