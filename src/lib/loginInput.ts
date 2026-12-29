import { hexToBytes } from '@noble/hashes/utils.js';
import { getPublicKey, nip19 } from 'nostr-tools';

/** What someone typed or pasted into the login field. */
export type LoginInput =
  | { kind: 'empty' }
  | { kind: 'nsec'; nsec: string; pubkey: string }
  | { kind: 'encrypted'; ncryptsec: string }
  | { kind: 'words'; words: string }
  | { kind: 'bunker'; uri: string }
  | { kind: 'public' }
  | { kind: 'invalid' };

const HEX_KEY = /^[0-9a-f]{64}$/i;

/**
 * Reads a secret key in any form people keep one: nsec, 64 hex characters, an encrypted key
 * (ncryptsec, NIP-49), seed words (NIP-06) or a bunker link. A public key (npub) is told apart so the error can say so.
 */
export function readLoginInput(raw: string): LoginInput {
  const value = raw.trim().replace(/^nostr:/i, '');
  if (!value) return { kind: 'empty' };
  if (value.startsWith('bunker://')) return { kind: 'bunker', uri: value };

  const lower = value.toLowerCase();
  if (lower.startsWith('ncryptsec1')) return { kind: 'encrypted', ncryptsec: lower };
  if (lower.startsWith('npub1') || lower.startsWith('nprofile1')) return { kind: 'public' };

  const words = lower.split(/\s+/);
  if (words.length >= 12 && words.length <= 24 && words.length % 3 === 0 && words.every((word) => /^[a-z]+$/.test(word))) return { kind: 'words', words: words.join(' ') };

  try {
    if (lower.startsWith('nsec1')) {
      const decoded = nip19.decode(lower);
      if (decoded.type !== 'nsec') return { kind: 'invalid' };
      return { kind: 'nsec', nsec: lower, pubkey: getPublicKey(decoded.data) };
    }
    if (HEX_KEY.test(value)) {
      const secret = hexToBytes(lower);
      return { kind: 'nsec', nsec: nip19.nsecEncode(secret), pubkey: getPublicKey(secret) };
    }
  } catch {
    return { kind: 'invalid' };
  }
  return { kind: 'invalid' };
}

/** The key that seed words stand for (NIP-06). Throws when they are not real seed words. */
export async function keyFromWords(words: string): Promise<string> {
  const { privateKeyFromSeedWords, validateWords } = await import('nostr-tools/nip06');
  if (!validateWords(words)) throw new Error('Not seed words');
  return nip19.nsecEncode(privateKeyFromSeedWords(words));
}

/** Opens an encrypted key with its password. Throws when the password is wrong. */
export async function decryptLoginKey(ncryptsec: string, password: string): Promise<string> {
  // Loaded on use: the key derivation is deliberately slow and only this step needs it.
  const { decrypt } = await import('nostr-tools/nip49');
  return nip19.nsecEncode(decrypt(ncryptsec, password));
}

/**
 * Locks a key with a password (NIP-49), for a copy to keep. The password is needed to open it
 * again. Slow on purpose, so guessing passwords is too.
 */
export async function encryptLoginKey(nsec: string, password: string): Promise<string> {
  const decoded = nip19.decode(nsec.trim());
  if (decoded.type !== 'nsec') throw new Error('Invalid nsec key');
  const { encrypt } = await import('nostr-tools/nip49');
  try {
    // 0x02: this app does not track how the key was handled before.
    return encrypt(decoded.data, password, 16, 0x02);
  } finally {
    decoded.data.fill(0);
  }
}

const KEY_IN_TEXT = /\b(?:nsec1[02-9ac-hj-np-z]{58}|ncryptsec1[02-9ac-hj-np-z]{150,})\b|\bbunker:\/\/\S+/i;

/** The first key or bunker link in a key file's text, or undefined. */
export function findKeyInText(text: string): string | undefined {
  const found = text.match(KEY_IN_TEXT)?.[0];
  if (found) return found;
  const bare = text.trim();
  return /^[0-9a-f]{64}$/i.test(bare) ? bare : undefined;
}
