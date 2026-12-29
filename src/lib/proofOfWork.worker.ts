import { sha256 } from '@noble/hashes/sha2.js';

import type { WorkRequest } from '@/lib/proofOfWork';

function zeroBits(hash: Uint8Array): number {
  let bits = 0;
  for (const byte of hash) {
    if (byte !== 0) return bits + Math.clz32(byte) - 24;
    bits += 8;
  }
  return bits;
}

/** The counter keeps one length, so only its own bytes change between tries. */
const DIGITS = 12;

/** Tries one nonce after another until the event's id starts with enough zero bits (NIP-13). */
self.onmessage = ({ data }: MessageEvent<WorkRequest>) => {
  const { before, after, difficulty, prefix } = data;
  const encoder = new TextEncoder();
  const start = encoder.encode(before + prefix);
  const end = encoder.encode(after);
  const bytes = new Uint8Array(start.length + DIGITS + end.length);
  bytes.set(start);
  bytes.fill(48, start.length, start.length + DIGITS);
  bytes.set(end, start.length + DIGITS);
  while (zeroBits(sha256(bytes)) < difficulty) {
    let at = start.length + DIGITS - 1;
    while (bytes[at] === 57) bytes[at--] = 48;
    bytes[at]++;
  }
  self.postMessage(prefix + new TextDecoder().decode(bytes.subarray(start.length, start.length + DIGITS)));
};
