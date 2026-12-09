import type { NostrEvent } from '@nostrify/nostrify';
import { verifyEvent } from 'nostr-tools';

/**
 * The nostr.buzz supporter badge (NIP-58). The push server signs one award, kind 8, for each
 * person whose zaps to nostr.buzz reach 200 sats, with the same key that signs its zap
 * receipts. A bomb carries its sender's award, so anyone can check it offline.
 */
export const SUPPORTER_BADGE_ISSUER = '9e890b9a50d66676338627b6b4d695954e3a74fb3da6608660c790a81d3b1335';
export const SUPPORTER_BADGE = `30009:${SUPPORTER_BADGE_ISSUER}:nostr-buzz-supporter`;
/** The tag on a bomb that holds its sender's award, as JSON. */
export const PROOF_TAG = 'proof';

const HEX64 = /^[0-9a-f]{64}$/;
const MAX_PROOF = 2048;
/** Verdicts by the exact proof text and sender: the same text always means the same event. */
const verdicts = new Map<string, boolean>();

/** True for a correctly signed supporter award naming `pubkey`. */
export function isSupporterAward(value: unknown, pubkey: string): value is NostrEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<NostrEvent>;
  if (event.kind !== 8 || event.pubkey !== SUPPORTER_BADGE_ISSUER || typeof event.id !== 'string' || !HEX64.test(event.id)) return false;
  if (typeof event.sig !== 'string' || typeof event.content !== 'string' || !Number.isSafeInteger(event.created_at)) return false;
  if (!Array.isArray(event.tags) || event.tags.length > 8) return false;
  const named = event.tags.some((tag) => Array.isArray(tag) && tag[0] === 'p' && tag[1] === pubkey);
  const badge = event.tags.some((tag) => Array.isArray(tag) && tag[0] === 'a' && tag[1] === SUPPORTER_BADGE);
  if (!named || !badge) return false;
  try {
    // A clean copy: nostr-tools trusts a verdict remembered on the object it is given.
    const { id, pubkey: issuer, created_at, kind, tags, content, sig } = event as NostrEvent;
    return verifyEvent({ id, pubkey: issuer, created_at, kind, tags, content, sig });
  } catch {
    return false;
  }
}

/** Whether these tags carry a valid supporter award for the message's own sender. */
export function hasSupporterProof(tags: readonly string[][], pubkey: string): boolean {
  const raw = tags.find(([name]) => name === PROOF_TAG)?.[1];
  if (!raw || raw.length > MAX_PROOF) return false;
  const key = pubkey + '\n' + raw;
  let valid = verdicts.get(key);
  if (valid === undefined) {
    try {
      valid = isSupporterAward(JSON.parse(raw), pubkey);
    } catch {
      valid = false;
    }
    // Chats re-render often: remember each check, but not without limit.
    if (verdicts.size > 500) verdicts.clear();
    verdicts.set(key, valid);
  }
  return valid;
}
