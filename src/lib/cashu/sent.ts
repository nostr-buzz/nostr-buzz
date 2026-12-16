/**
 * Ecash tokens this device made to hand out, kept until someone claims them so they can still be
 * taken back. One list per account; each entry names its mint. The token itself is stored NIP-44
 * encrypted to the account, like the wallet's other copies on this device.
 */
export interface SentEntry {
  id: string;
  /** The mint, as the wallet names it. */
  mint: string;
  amount: number;
  /** The token, encrypted to the account. */
  data: string;
  /** SHA-256 of the token (hex), to find the entry when the token comes back in. */
  hash: string;
  /** When it was made, in seconds. */
  at: number;
}

const CHANGED = 'nostr-buzz:cashu-sent-changed';
const sentKey = (pubkey: string) => `nostr-buzz:cashu-sent:${pubkey}`;

function isEntry(value: unknown): value is SentEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.id === 'string' && typeof entry.mint === 'string' && typeof entry.data === 'string'
    && typeof entry.hash === 'string' && typeof entry.amount === 'number' && typeof entry.at === 'number';
}

/** The stored list as text: a stable snapshot for React to compare. */
export function sentSnapshot(pubkey: string): string {
  try {
    return localStorage.getItem(sentKey(pubkey)) ?? '';
  } catch {
    return '';
  }
}

export function parseSent(text: string): SentEntry[] {
  if (!text) return [];
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value.filter(isEntry) : [];
  } catch {
    return [];
  }
}

export const readSent = (pubkey: string): SentEntry[] => parseSent(sentSnapshot(pubkey));

function writeSent(pubkey: string, list: SentEntry[]): boolean {
  try {
    if (list.length) localStorage.setItem(sentKey(pubkey), JSON.stringify(list));
    else localStorage.removeItem(sentKey(pubkey));
    return true;
  } catch {
    // Storage full or blocked.
    return false;
  } finally {
    window.dispatchEvent(new Event(CHANGED));
  }
}

/** Keep a sent token. False when this device could not store it. */
export function addSent(pubkey: string, entry: SentEntry): boolean {
  return writeSent(pubkey, [...readSent(pubkey), entry]);
}

/** Forget the entries that `match` picks (taken back, or claimed by the receiver). */
export function dropSent(pubkey: string, match: (entry: SentEntry) => boolean): void {
  const list = readSent(pubkey);
  const left = list.filter((entry) => !match(entry));
  if (left.length !== list.length) writeSent(pubkey, left);
}

export function subscribeSent(listener: () => void): () => void {
  window.addEventListener(CHANGED, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener('storage', listener);
  };
}
