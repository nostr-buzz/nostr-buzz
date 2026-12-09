/**
 * Bombs: a louder buzz, unlocked once per account by zapping nostr.buzz 200 sats.
 *
 * What each account is known to have zapped is kept on this device, so the unlock is
 * instant after the first time. It is filled in by a payment made here or by looking up
 * past zaps (public receipts and the supporters board).
 */

export const BOMB_PRICE_SATS = 200;
/** Per chat, so one chat can't be carpet-bombed. */
export const BOMB_COOLDOWN_MS = 20_000;

const SUPPORT_KEY = 'nostr-buzz:bomb-support';
const listeners = new Set<() => void>();
/** Used when storage refuses writes (private mode, full disk): the unlock lasts this session. */
let unsaved: string | undefined;

export function supportSnapshot(): string {
  if (unsaved !== undefined) return unsaved;
  try {
    return localStorage.getItem(SUPPORT_KEY) ?? '';
  } catch {
    return '';
  }
}

function parseSupport(snapshot: string): Record<string, number> {
  try {
    const value: unknown = JSON.parse(snapshot || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const support: Record<string, number> = {};
    for (const [pubkey, sats] of Object.entries(value)) {
      if (/^[0-9a-f]{64}$/.test(pubkey) && Number.isSafeInteger(sats) && sats > 0) support[pubkey] = sats;
    }
    return support;
  } catch {
    return {};
  }
}

export function supportedSatsOf(snapshot: string, pubkey: string): number {
  return parseSupport(snapshot)[pubkey] ?? 0;
}

export function subscribeSupport(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === SUPPORT_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function writeSupport(pubkey: string, next: (current: number) => number) {
  const support = parseSupport(supportSnapshot());
  const sats = next(support[pubkey] ?? 0);
  if (sats === support[pubkey] || !Number.isSafeInteger(sats) || sats <= 0) return;
  support[pubkey] = sats;
  const value = JSON.stringify(support);
  try {
    localStorage.setItem(SUPPORT_KEY, value);
    unsaved = undefined;
  } catch {
    unsaved = value;
  }
  for (const listener of listeners) listener();
}

/** A zap just paid from this device. */
export function addSupport(pubkey: string, sats: number) {
  writeSupport(pubkey, (current) => current + sats);
}

/** A total found by looking up past zaps. Never lowers what is already known. */
export function noteSupportTotal(pubkey: string, total: number) {
  writeSupport(pubkey, (current) => Math.max(current, total));
}

/** When each chat last got a bomb, so the cooldown survives leaving and reopening it. */
const bombedAt = new Map<string, number>();

export function bombCooldownLeft(conversationId: string): number {
  return Math.max(0, BOMB_COOLDOWN_MS - (Date.now() - (bombedAt.get(conversationId) ?? 0)));
}

export function noteBombDropped(conversationId: string) {
  bombedAt.set(conversationId, Date.now());
}
