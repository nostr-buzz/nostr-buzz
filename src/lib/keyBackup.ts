import { getPublicKey, nip19 } from 'nostr-tools';

/**
 * Whether a person has kept a copy of their secret key (nsec), per account on this device. Only
 * the dates are stored here, never the key. An account that logs in with a key someone pasted or
 * downloaded at sign-up counts as saved; any other key login is reminded until they say so.
 */

const PREFIX = 'nostr:key-backup:';
/** "Later" quiets the reminder for this long. */
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

interface BackupRecord {
  savedAt?: number;
  snoozedUntil?: number;
}

const listeners = new Set<() => void>();

function read(pubkey: string): BackupRecord {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PREFIX + pubkey) ?? '{}');
    if (!value || typeof value !== 'object') return {};
    const { savedAt, snoozedUntil } = value as Record<string, unknown>;
    return {
      savedAt: typeof savedAt === 'number' ? savedAt : undefined,
      snoozedUntil: typeof snoozedUntil === 'number' ? snoozedUntil : undefined,
    };
  } catch {
    return {};
  }
}

function write(pubkey: string, record: BackupRecord) {
  try {
    localStorage.setItem(PREFIX + pubkey, JSON.stringify(record));
  } catch {
    // Storage full or blocked: the reminder simply shows again next time.
  }
  listeners.forEach(listener => listener());
}

export function markKeySaved(pubkey: string): void {
  write(pubkey, { savedAt: Date.now() });
}

export function snoozeKeyBackup(pubkey: string): void {
  write(pubkey, { ...read(pubkey), snoozedUntil: Date.now() + SNOOZE_MS });
}

export function subscribeKeyBackup(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(PREFIX)) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * The account's backup state as one comparable string, `<savedAt>|<snoozed now: 0 or 1>`, for
 * `useSyncExternalStore`.
 */
export function keyBackupSnapshot(pubkey: string | undefined): string {
  if (!pubkey) return '|0';
  const record = read(pubkey);
  return `${record.savedAt ?? ''}|${(record.snoozedUntil ?? 0) > Date.now() ? 1 : 0}`;
}

/** The public key of an nsec, or undefined when it isn't one. */
export function nsecPubkey(nsec: string): string | undefined {
  try {
    const decoded = nip19.decode(nsec.trim());
    return decoded.type === 'nsec' ? getPublicKey(decoded.data) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Saves the key as a small text file: as it is, or `locked` with a password (ncryptsec, NIP-49).
 * Returns the account's public key.
 */
export function downloadKeyFile(nsec: string, locked?: string): string {
  const pubkey = nsecPubkey(nsec);
  if (!pubkey) throw new Error('Invalid nsec key');
  const npub = nip19.npubEncode(pubkey);
  const filename = `nostr-${location.hostname.replaceAll(/\./g, '-')}-${npub.slice(5, 9)}.${locked ? 'ncryptsec' : 'nsec'}.txt`;
  const url = URL.createObjectURL(new Blob([locked ?? nsec], { type: 'text/plain; charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Some browsers start the download a moment after the click.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return pubkey;
}
