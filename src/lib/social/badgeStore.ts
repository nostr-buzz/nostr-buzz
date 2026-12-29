import type { NostrEvent } from '@nostrify/nostrify';

import {
  type Badge, BADGE_AWARD, type BadgeAward, badgeCoordinate, BADGE_DEFINITION, latestBadges, LEGACY_PROFILE_BADGES,
  LEGACY_PROFILE_BADGES_ID, parseAward, parseShownBadges, PROFILE_BADGES, type ShownBadge,
} from '@/lib/social/badges';

/**
 * Every badge event seen so far. Relays answer late, in part or not at all, so an answer only ever
 * adds to what is known: a badge goes away when its issuer deletes it, never because a relay was
 * slow. The user's own badges are also kept on the device, so they are there at once next time.
 */
const DELETION = 5;
const KINDS = new Set([BADGE_AWARD, BADGE_DEFINITION, PROFILE_BADGES, LEGACY_PROFILE_BADGES, DELETION]);
const PREFIX = 'nostr-buzz:badges:';
const MAX_BYTES = 300_000;

const known = new Map<string, NostrEvent>();
const opened = new Set<string>();

export function rememberBadgeEvents(events: Iterable<NostrEvent>): void {
  for (const event of events) if (KINDS.has(event.kind)) known.set(event.id, event);
}

export type ChangeShown = (shown: ShownBadge[]) => ShownBadge[];
/** Changes a person made to their shown badges that are not published yet, oldest first. */
const unsaved = new Map<string, ChangeShown[]>();

export function addChange(pubkey: string, change: ChangeShown): void {
  unsaved.set(pubkey, [...unsaved.get(pubkey) ?? [], change]);
}

export function dropChanges(pubkey: string, changes: readonly ChangeShown[]): void {
  unsaved.set(pubkey, (unsaved.get(pubkey) ?? []).filter(change => !changes.includes(change)));
}

const isNewer = (a: NostrEvent, b: NostrEvent) => a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id);

function newest(kind: number, pubkey: string): NostrEvent | undefined {
  let found: NostrEvent | undefined;
  for (const event of known.values()) {
    if (event.kind !== kind || event.pubkey !== pubkey) continue;
    if (kind === LEGACY_PROFILE_BADGES && !event.tags.some(([name, value]) => name === 'd' && value === LEGACY_PROFILE_BADGES_ID)) continue;
    if (!found || isNewer(event, found)) found = event;
  }
  return found;
}

/** The newest lists of shown badges known for a person, in the current and the older form. */
export const shownLists = (pubkey: string) => ({ list: newest(PROFILE_BADGES, pubkey), legacy: newest(LEGACY_PROFILE_BADGES, pubkey) });

/** Whether the author of an event asked for it to be deleted (NIP-09). */
function deletedCheck(): (event: NostrEvent) => boolean {
  const ids = new Set<string>();
  const addresses = new Map<string, number>();
  for (const { kind, pubkey, tags, created_at } of known.values()) {
    if (kind !== DELETION) continue;
    for (const [name, value = ''] of tags) {
      if (name === 'e') ids.add(`${pubkey}:${value}`);
      if (name === 'a' && value.startsWith(`${BADGE_DEFINITION}:${pubkey}:`)) addresses.set(value, Math.max(created_at, addresses.get(value) ?? 0));
    }
  }
  return event => {
    if (ids.has(`${event.pubkey}:${event.id}`)) return true;
    if (event.kind !== BADGE_DEFINITION) return false;
    const identifier = event.tags.find(([name]) => name === 'd')?.[1] ?? '';
    return event.created_at <= (addresses.get(badgeCoordinate(event.pubkey, identifier)) ?? -1);
  };
}

/** The badges known, all of them or one issuer's, newest first. */
export function knownBadges(issuer?: string): Badge[] {
  const deleted = deletedCheck();
  return latestBadges([...known.values()].filter(event => event.kind === BADGE_DEFINITION && (!issuer || event.pubkey === issuer) && !deleted(event)));
}

/** The awards known that a check accepts, newest first. */
export function knownAwards(accepts: (award: BadgeAward) => boolean): BadgeAward[] {
  const deleted = deletedCheck();
  return [...known.values()].flatMap(event => {
    const award = deleted(event) ? undefined : parseAward(event);
    return award && accepts(award) ? [award] : [];
  }).sort((a, b) => b.event.created_at - a.event.created_at);
}

export interface PersonBadges {
  received: { badge: Badge; award: BadgeAward; coordinate: string }[];
  shown: ShownBadge[];
}

/** What a person was given and what they show, with their unsaved changes. */
export function personBadges(pubkey: string): PersonBadges {
  const { list, legacy } = shownLists(pubkey);
  const shown = (unsaved.get(pubkey) ?? []).reduce((now, change) => change(now), parseShownBadges(list ?? legacy));
  const pinned = new Map(shown.map(item => [item.coordinate, item.awardId]));
  // One row per badge: the award the profile points at, else the earliest one.
  const chosen = new Map<string, BadgeAward>();
  for (const award of knownAwards(({ recipients }) => recipients.includes(pubkey)).reverse()) {
    if (!chosen.has(award.coordinate) || pinned.get(award.coordinate) === award.event.id) chosen.set(award.coordinate, award);
  }
  const badges = new Map(knownBadges().map(badge => [badgeCoordinate(badge.pubkey, badge.identifier), badge]));
  const received = [...chosen].flatMap(([coordinate, award]) => {
    const badge = badges.get(coordinate);
    return badge ? [{ badge, award, coordinate }] : [];
  }).sort((a, b) => b.award.event.created_at - a.award.event.created_at);
  return { received, shown };
}

function isEvent(value: unknown): value is NostrEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  return typeof event.id === 'string' && typeof event.pubkey === 'string' && typeof event.sig === 'string'
    && typeof event.kind === 'number' && typeof event.created_at === 'number' && typeof event.content === 'string'
    && Array.isArray(event.tags) && event.tags.every(tag => Array.isArray(tag) && tag.every(item => typeof item === 'string'));
}

/** Reads what this device kept of the user's own badges, once. */
export function openOwnBadges(pubkey: string): void {
  if (opened.has(pubkey)) return;
  opened.add(pubkey);
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PREFIX + pubkey) ?? '[]');
    if (Array.isArray(stored)) rememberBadgeEvents(stored.filter(isEvent));
  } catch {
    // Unreadable or switched off: the relays have them.
  }
}

export function keepOwnBadges(pubkey: string): void {
  const { list, legacy } = shownLists(pubkey);
  const { received } = personBadges(pubkey);
  const issuers = new Set(received.map(({ badge }) => badge.pubkey));
  const deletions = [...known.values()].filter(({ kind, pubkey: author }) => kind === DELETION && (author === pubkey || issuers.has(author)));
  const wanted = [list, legacy, ...received.flatMap(({ badge, award }) => [badge.event, award.event]), ...knownBadges(pubkey).map(badge => badge.event), ...deletions];
  const kept = new Map<string, string>();
  let size = 0;
  for (const event of wanted) {
    if (!event || kept.has(event.id)) continue;
    const { id, pubkey: author, sig, kind, created_at, content, tags } = event;
    const text = JSON.stringify({ id, pubkey: author, sig, kind, created_at, content, tags });
    // An award that names thousands of people is left to the relays.
    if (size + text.length > MAX_BYTES) continue;
    size += text.length;
    kept.set(id, text);
  }
  try {
    localStorage.setItem(PREFIX + pubkey, `[${[...kept.values()].join(',')}]`);
  } catch {
    // Storage is full or switched off: they load from the relays as before.
  }
}
