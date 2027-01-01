/**
 * localStorage for private things: group keys, unsent drafts, messages to send later, what was last
 * synced and the remote signer's key. While the app lock is on they are kept encrypted with the key
 * vault's data key; the rest of the time they are stored as they are. Reads and writes stay synchronous.
 *
 * A value that can't be opened (its vault is gone) reads as missing.
 */
import { keyVault, type VaultBox } from '@/lib/keyVault';

/** Everything saved under these is private. */
const PREFIXES = ['nostr-buzz:groups:', 'nostr-buzz:scheduled-messages:', 'nostr-buzz:draft:', 'nostr-buzz:draft-emoji:', 'nostr-buzz:signer:', 'nostr-buzz:live-location:', 'nostr-buzz:contact-notes:', 'nostr-buzz:saved-replies:', 'nostr-buzz:sync:'];
const MARK = 'buzz-sealed:1:';

const isSealed = (raw: string) => raw.startsWith(MARK);

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

function sealValue(box: VaultBox, key: string, value: string): string {
  return MARK + toBase64(box.seal(key, value));
}

function openValue(box: VaultBox, key: string, raw: string): string | undefined {
  try {
    return box.open(key, Uint8Array.from(atob(raw.slice(MARK.length)), (char) => char.charCodeAt(0)));
  } catch {
    return undefined;
  }
}

/** The last value opened for each key, so repeated reads don't decrypt again. */
const opened = new Map<string, { raw: string; value: string }>();

export const privateStore = {
  getItem(key: string): string | null {
    const raw = localStorage.getItem(key);
    if (raw === null || !isSealed(raw)) return raw;
    const box = keyVault.box();
    if (!box) return null;
    const last = opened.get(key);
    if (last?.raw === raw) return last.value;
    const value = openValue(box, key, raw);
    if (value === undefined) return null;
    opened.set(key, { raw, value });
    return value;
  },
  /** Throws when the lock is on but not open here: private things are never written in the clear then. */
  setItem(key: string, value: string): void {
    const writer = keyVault.writer();
    if (writer === 'closed') throw new Error('Locked');
    localStorage.setItem(key, writer === 'plain' ? value : sealValue(writer, key, value));
  },
  removeItem(key: string): void {
    opened.delete(key);
    localStorage.removeItem(key);
  },
};

function privateKeys(): string[] {
  try {
    return Object.keys(localStorage).filter((key) => PREFIXES.some((prefix) => key.startsWith(prefix)));
  } catch {
    return [];
  }
}

/** Encrypts what was saved before the lock was on. */
export function sealPrivateStore(box: VaultBox): void {
  for (const key of privateKeys()) {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null && !isSealed(raw)) localStorage.setItem(key, sealValue(box, key, raw));
    } catch {
      // Full: the next unlock tries again.
    }
  }
}

/** Puts everything back as it was, before the lock goes off. */
export function unsealPrivateStore(box: VaultBox): void {
  opened.clear();
  for (const key of privateKeys()) {
    const raw = localStorage.getItem(key);
    if (raw === null || !isSealed(raw)) continue;
    const value = openValue(box, key, raw);
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }
}

/** Removes all of it, for a forgotten PIN. */
export function forgetPrivateStore(): void {
  opened.clear();
  for (const key of privateKeys()) localStorage.removeItem(key);
}
