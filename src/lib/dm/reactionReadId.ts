import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';

const encoder = new TextEncoder();

/** An account-scoped receipt shared by different gift wraps of the same verified kind-7 rumor. */
export function dmReactionReadId(owner: string, rumorId: string): string {
  return hex.encode(sha256(encoder.encode(`nostr.buzz/dm-reaction-read/v1:${owner}:${rumorId}`)));
}
