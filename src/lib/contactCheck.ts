/**
 * Contact check: both people see the same code when each of them talks to the other's real key.
 * It is made from the two public keys, so nothing is sent. NIP.md, "Contact check".
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

const DIGITS = 60;
const QR_PREFIX = 'buzz-check-v1:';

/** Sixty digits, the same for both people whoever asks. */
export function contactCode(me: string, other: string): string {
  const number = BigInt(`0x${bytesToHex(sha256(utf8ToBytes(['buzz-check-v1', ...[me, other].sort()].join('\n'))))}`);
  return (number % 10n ** BigInt(DIGITS)).toString().padStart(DIGITS, '0');
}

/** In fives, as people read them aloud. */
export const codeGroups = (code: string) => code.match(/\d{5}/g) ?? [];

export const contactQr = (code: string) => QR_PREFIX + code;

/** What a scanned QR code says about this contact. */
export function compareQr(text: string, code: string): 'same' | 'different' | 'other' {
  const scanned = text.trim();
  if (!scanned.startsWith(QR_PREFIX) || !/^\d{60}$/.test(scanned.slice(QR_PREFIX.length))) return 'other';
  return scanned.slice(QR_PREFIX.length) === code ? 'same' : 'different';
}
