import type { NostrEvent } from '@nostrify/nostrify';
import { nip19, verifyEvent } from 'nostr-tools';

import { parseEmojiPackAddress } from '@/lib/customEmoji';
import { ARTICLE_KIND, articleRelayHints, parseArticleAddress, validArticleIdentifier } from '@/lib/social/articles';

export const EMOJI_PACK_KIND = 30030;
export const SOCIAL_REPOST_KINDS = [String(ARTICLE_KIND), String(EMOJI_PACK_KIND)];

export interface SocialAddress {
  kind: typeof ARTICLE_KIND | typeof EMOJI_PACK_KIND;
  pubkey: string;
  identifier: string;
}

export function socialAddress(value: string | undefined): SocialAddress | undefined {
  const article = parseArticleAddress(value);
  if (article) return { ...article, kind: ARTICLE_KIND };
  const pack = parseEmojiPackAddress(value);
  if (pack && validArticleIdentifier(pack.identifier)) {
    return { kind: EMOJI_PACK_KIND, pubkey: pack.pubkey, identifier: pack.identifier };
  }
}

/** A revision ID alone supplies no author or d tag. Recover both from the signed event. */
export function revisionAddress(event: NostrEvent): SocialAddress | undefined {
  if (!verifiedSocialEvent(event)) return;
  const identifier = event.tags.find(([key]) => key === 'd')?.[1];
  if (identifier !== undefined) return socialAddress(`${event.kind}:${event.pubkey}:${identifier}`);
}

export function notificationTarget(address: SocialAddress, hints: readonly string[] = []) {
  const path = '/' + nip19.naddrEncode({ ...address, relays: articleRelayHints(hints) });
  return { kind: address.kind, pubkey: address.pubkey, path };
}

export type NotificationTarget = ReturnType<typeof notificationTarget>;

// Copies of an event can inherit nostr-tools' cached signature result through object spread.
// Verify the wire fields once for each immutable object received by the social feed.
const signatures = new WeakMap<NostrEvent, boolean>();
export function verifiedSocialEvent(event: NostrEvent): boolean {
  const cached = signatures.get(event);
  if (cached !== undefined) return cached;
  const { id, sig, kind, pubkey, content, tags, created_at } = event;
  const valid = Number.isSafeInteger(created_at) && created_at >= 0 &&
    verifyEvent({ id, sig, kind, pubkey, content, tags, created_at });
  signatures.set(event, valid);
  return valid;
}
