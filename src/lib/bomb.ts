import type { NostrEvent } from '@nostrify/nostrify';

import { isSupporterAward } from '@/lib/supporterBadge';

/**
 * Bombs: a louder buzz, unlocked once per account by zapping nostr.buzz 200 sats.
 *
 * The unlock is the supporter badge award the nostr.buzz server signs (see supporterBadge.ts).
 * It is kept on this device per account, and every bomb carries it so receivers can check it.
 */

export const BOMB_PRICE_SATS = 200;
/** Per chat, so one chat can't be carpet-bombed. */
export const BOMB_COOLDOWN_MS = 20_000;

const BADGE_KEY = 'nostr-buzz:supporter-badge';
const listeners = new Set<() => void>();
/** Used when storage refuses writes (private mode, full disk): the unlock lasts this session. */
let unsaved: string | undefined;
let parsed: { snapshot: string; awards: Record<string, NostrEvent> } | undefined;

export function badgeSnapshot(): string {
  if (unsaved !== undefined) return unsaved;
  try {
    return localStorage.getItem(BADGE_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Valid awards by pubkey. Checked once per stored value, not on every render. */
function awardsIn(snapshot: string): Record<string, NostrEvent> {
  if (parsed?.snapshot === snapshot) return parsed.awards;
  const awards: Record<string, NostrEvent> = {};
  try {
    const value: unknown = JSON.parse(snapshot || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [pubkey, award] of Object.entries(value)) {
        if (isSupporterAward(award, pubkey)) awards[pubkey] = award;
      }
    }
  } catch {
    // Damaged storage: no awards until the next lookup saves one again.
  }
  parsed = { snapshot, awards };
  return awards;
}

export function badgeOf(snapshot: string, pubkey: string): NostrEvent | undefined {
  return awardsIn(snapshot)[pubkey];
}

/** This account's supporter award, if this device has it. */
export function currentBadge(pubkey: string): NostrEvent | undefined {
  return badgeOf(badgeSnapshot(), pubkey);
}

export function subscribeBadges(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === BADGE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function saveBadge(pubkey: string, award: unknown) {
  if (!isSupporterAward(award, pubkey)) return;
  const awards = { ...awardsIn(badgeSnapshot()) };
  if (awards[pubkey]?.id === award.id) return;
  awards[pubkey] = award;
  const value = JSON.stringify(awards);
  try {
    localStorage.setItem(BADGE_KEY, value);
    unsaved = undefined;
  } catch {
    unsaved = value;
  }
  for (const listener of listeners) listener();
}

/** When each chat last got a bomb, so the cooldown survives leaving and reopening it. */
const bombedAt = new Map<string, number>();

export function bombCooldownLeft(conversationId: string): number {
  return Math.max(0, BOMB_COOLDOWN_MS - (Date.now() - (bombedAt.get(conversationId) ?? 0)));
}

export function noteBombDropped(conversationId: string) {
  bombedAt.set(conversationId, Date.now());
}
