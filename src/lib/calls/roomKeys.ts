import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js';
import { getPublicKey } from 'nostr-tools';

export const ROOM_CALL_KIND = 23314;
export const ROOM_RING_SECONDS = 45;
export type RoomPhase = 'offer' | 'answer' | 'ringing' | 'decline' | 'end' | 'busy' | 'hold' | 'resume';
export interface RoomInvite { secret: string; broker: string }

const utf8 = new TextEncoder();
// Fixed channel identifier shared by interoperable one-to-one call clients.
const callNamespace = hexToBytes('64efb757a6306ce392d906ed200b8b4a9d2857c39680999877ed85c4f413fa32');
const epochZero = new Uint8Array(8);
const info = (label: string) => concatBytes(utf8.encode(label), Uint8Array.of(0), callNamespace, epochZero);
const roomInfo = info('concord/voice-signer');
const mediaInfo = info('concord/voice-media');

/** CORD-07, epoch zero. These per-call derivations never enter a key cache. */
export function deriveCallKeys(secret: string): { roomKey: Uint8Array; mediaKey: Uint8Array; callId: string } {
  if (!/^[0-9a-f]{64}$/i.test(secret)) throw new Error('Invalid call secret.');
  const ikm = hexToBytes(secret);
  try {
    let roomKey = hkdf(sha256, ikm, undefined, roomInfo, 32);
    for (let counter = 0; !secp256k1.utils.isValidSecretKey(roomKey); counter++) {
      if (counter > 255) throw new Error('Could not derive the call room.');
      roomKey = hkdf(sha256, ikm, undefined, concatBytes(roomInfo, Uint8Array.of(counter)), 32);
    }
    return { roomKey, mediaKey: hkdf(sha256, ikm, undefined, mediaInfo, 32), callId: getPublicKey(roomKey) };
  } finally {
    ikm.fill(0);
  }
}

export function mintRoomCall(): { callId: string; secret: string } {
  const secret = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  return { secret, callId: deriveCallKeys(secret).callId };
}
