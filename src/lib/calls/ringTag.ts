/**
 * The `ring` tag: who is calling, readable without the account's key.
 *
 * With the app lock on, the service worker has no account key, so it can't open a call's gift
 * wrap. The two people of a chat share a NIP-44 conversation key; a key derived from it, used
 * for nothing else, seals a short note on the wrap: the call's id and what happened to it. The
 * worker keeps those derived keys for people the user knows. They open no message, and only
 * someone who has the chat's key can make a phone ring. Documented in NIP.md.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { nip44, type NostrEvent } from 'nostr-tools';

import type { RoomPhase } from './roomKeys';

const TAG = 'ring';
const NONCE_LENGTH = 24;
const PHASES: readonly RoomPhase[] = ['offer', 'answer', 'decline', 'end'];
const utf8 = new TextEncoder();
const KEY_INFO = utf8.encode('nostr-buzz call ring');

export interface RingNote {
  phase: RoomPhase;
  callId: string;
  video: boolean;
  /** Pubkey of who did it: the other person, or the user on another device. */
  from: string;
  /** A group call: the group's id. */
  group?: string;
}

type Envelope = Pick<NostrEvent, 'tags' | 'created_at'>;

/** The key for calls between two people (hex), the same on both sides. */
export function callRingKey(secret: string, peer: string): string {
  return bytesToHex(hkdf(sha256, nip44.v2.utils.getConversationKey(hexToBytes(secret), peer), undefined, KEY_INFO, 32));
}

/** Ties a note to its recipient and time, so it can't ring anyone else or later. */
const boundTo = (recipient: string, createdAt: number, expiration: number) => utf8.encode(`${recipient}:${createdAt}:${expiration}`);

export function ringTag(key: string, note: RingNote, recipient: string, createdAt: number, expiration: number): string[] {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_LENGTH));
  const text = utf8.encode(JSON.stringify([note.phase, note.callId, note.video ? 1 : 0, note.from, ...(note.group ? [note.group] : [])]));
  return [TAG, bytesToHex(nonce) + bytesToHex(xchacha20poly1305(hexToBytes(key), nonce, boundTo(recipient, createdAt, expiration)).encrypt(text))];
}

/** The note on a wrap and who it is about, when it was sealed with one of `keys` (pubkey -> key). */
export function openRing(event: Envelope, me: string, keys: Record<string, string>): { peer: string; note: RingNote } | undefined {
  const value = event.tags.find(([name]) => name === TAG)?.[1];
  const expiration = Number(event.tags.find(([name]) => name === 'expiration')?.[1]);
  if (!value || !/^(?:[0-9a-f]{2}){41,400}$/.test(value) || !Number.isSafeInteger(expiration)) return undefined;
  const sealed = hexToBytes(value);
  const nonce = sealed.subarray(0, NONCE_LENGTH);
  const data = sealed.subarray(NONCE_LENGTH);
  const bound = boundTo(me, event.created_at, expiration);
  for (const [peer, key] of Object.entries(keys)) {
    let text: Uint8Array;
    try {
      text = xchacha20poly1305(hexToBytes(key), nonce, bound).decrypt(data);
    } catch {
      continue; // Not from this person.
    }
    try {
      const [phase, callId, video, from, group] = JSON.parse(new TextDecoder().decode(text)) as unknown[];
      if (!PHASES.includes(phase as RoomPhase) || typeof callId !== 'string' || !/^[0-9a-f]{64}$/.test(callId)
        || (from !== peer && from !== me) || (phase === 'offer' && from !== peer)
        || (group !== undefined && (typeof group !== 'string' || !/^[0-9a-f]{64}$/.test(group)))) return undefined;
      return { peer, note: { phase: phase as RoomPhase, callId, video: video === 1, from, ...(group !== undefined && { group: group as string }) } };
    } catch {
      return undefined;
    }
  }
  return undefined;
}
