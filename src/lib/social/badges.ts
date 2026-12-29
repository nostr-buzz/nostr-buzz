import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { sanitizeUrl } from '@/lib/sanitize';

/**
 * Badges (NIP-58).
 *
 * A badge is defined by its issuer (kind 30009), awarded to people (kind 8) and shown on a
 * profile only once its owner accepts it (kind 10008: ordered pairs of the badge and the award).
 * An earlier form of that last list, kind 30008 with `d` = `profile_badges`, is still read.
 */
export const BADGE_DEFINITION = 30009;
export const BADGE_AWARD = 8;
export const PROFILE_BADGES = 10008;
export const LEGACY_PROFILE_BADGES = 30008;
export const LEGACY_PROFILE_BADGES_ID = 'profile_badges';

const HEX64 = /^[0-9a-f]{64}$/;
const MAX_NAME = 80;
const MAX_DESCRIPTION = 500;

export interface Badge {
  event: NostrEvent;
  /** The issuer. */
  pubkey: string;
  identifier: string;
  name: string;
  description: string;
  /** Full-size picture, https only. */
  image?: string;
  /** A smaller picture for rows and profiles, https only. */
  thumb?: string;
}

/** One badge given to one or more people. */
export interface BadgeAward {
  event: NostrEvent;
  /** `30009:<issuer>:<identifier>` */
  coordinate: string;
  recipients: string[];
}

/** A badge its owner chose to show: the badge and the award that proves it. */
export interface ShownBadge {
  coordinate: string;
  awardId: string;
}

const tagValue = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1];

export const badgeCoordinate = (pubkey: string, identifier: string) => `${BADGE_DEFINITION}:${pubkey}:${identifier}`;

export function parseBadgeCoordinate(value: string | undefined): { pubkey: string; identifier: string } | undefined {
  if (!value) return undefined;
  const [kind, pubkey, ...rest] = value.split(':');
  const identifier = rest.join(':');
  if (kind !== String(BADGE_DEFINITION) || !HEX64.test(pubkey ?? '') || !identifier) return undefined;
  return { pubkey, identifier };
}

/** Undefined for an event that is not a usable badge. */
export function parseBadge(event: NostrEvent): Badge | undefined {
  if (event.kind !== BADGE_DEFINITION) return undefined;
  const identifier = tagValue(event, 'd');
  if (!identifier || identifier.length > 200) return undefined;
  const thumbs = event.tags.filter(([key]) => key === 'thumb');
  // The smallest thumbnail of at least 128 px, else the first one given.
  const sized = thumbs
    .map(([, url, size]) => ({ url, width: Number(size?.split('x')[0]) || 0 }))
    .filter(({ width }) => width >= 128)
    .sort((a, b) => a.width - b.width)[0];
  const image = sanitizeUrl(tagValue(event, 'image'));
  return {
    event,
    pubkey: event.pubkey,
    identifier,
    name: (tagValue(event, 'name')?.trim() || identifier).slice(0, MAX_NAME),
    description: (tagValue(event, 'description')?.trim() ?? '').slice(0, MAX_DESCRIPTION),
    image,
    thumb: sanitizeUrl(sized?.url ?? thumbs[0]?.[1]) ?? image,
  };
}

/** The newest definition of each badge. */
export function latestBadges(events: readonly NostrEvent[]): Badge[] {
  const newest = new Map<string, NostrEvent>();
  for (const event of events) {
    const identifier = tagValue(event, 'd');
    if (event.kind !== BADGE_DEFINITION || !identifier) continue;
    const key = badgeCoordinate(event.pubkey, identifier);
    const known = newest.get(key);
    if (!known || event.created_at > known.created_at) newest.set(key, event);
  }
  return [...newest.values()].flatMap(event => parseBadge(event) ?? []).sort((a, b) => b.event.created_at - a.event.created_at);
}

/** Undefined unless the award was signed by the badge's own issuer. */
export function parseAward(event: NostrEvent): BadgeAward | undefined {
  if (event.kind !== BADGE_AWARD) return undefined;
  const coordinate = event.tags.find(([key, value]) => key === 'a' && value?.startsWith(`${BADGE_DEFINITION}:`))?.[1];
  const badge = parseBadgeCoordinate(coordinate);
  if (!coordinate || !badge || badge.pubkey !== event.pubkey) return undefined;
  const recipients = [...new Set(event.tags.filter(([key, value]) => key === 'p' && HEX64.test(value ?? '')).map(([, value]) => value))];
  return recipients.length ? { event, coordinate, recipients } : undefined;
}

/** The badges a profile shows, in its owner's order. A badge without its award is skipped. */
export function parseShownBadges(event: NostrEvent | undefined): ShownBadge[] {
  if (!event) return [];
  const shown: ShownBadge[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < event.tags.length - 1; i++) {
    const [name, coordinate] = event.tags[i];
    const [nextName, awardId] = event.tags[i + 1];
    if (name !== 'a' || nextName !== 'e' || !parseBadgeCoordinate(coordinate) || !HEX64.test(awardId ?? '') || seen.has(coordinate)) continue;
    seen.add(coordinate);
    shown.push({ coordinate, awardId });
    i++;
  }
  return shown;
}

/** Tags for the list of shown badges. `kept` are tags of the old list that are not badge pairs. */
export function shownBadgeTags(shown: readonly ShownBadge[], kept: readonly string[][] = []): string[][] {
  return [...kept, ...shown.flatMap(({ coordinate, awardId }) => [['a', coordinate], ['e', awardId]])];
}

/** Adds a badge at the end, or changes the award that proves it. */
export const withBadge = (item: ShownBadge) => (shown: ShownBadge[]): ShownBadge[] =>
  shown.some(({ coordinate }) => coordinate === item.coordinate)
    ? shown.map(other => other.coordinate === item.coordinate ? item : other)
    : [...shown, item];

export const withoutBadge = (coordinate: string) => (shown: ShownBadge[]): ShownBadge[] =>
  shown.filter(other => other.coordinate !== coordinate);

/** Puts one badge right before or after another. Badges that can't be drawn now keep their place. */
export const moveBadge = (item: ShownBadge, next: ShownBadge, after: boolean) => (shown: ShownBadge[]): ShownBadge[] => {
  const rest = withBadge(next)(withoutBadge(item.coordinate)(shown));
  const at = rest.findIndex(({ coordinate }) => coordinate === next.coordinate);
  return rest.toSpliced(after ? at + 1 : at, 0, item);
};

/** What a list holds besides its badge pairs (a `d` tag, badge sets), to keep when rewriting it. */
export function otherListTags(event: NostrEvent | undefined): string[][] {
  if (!event) return [];
  const pairs = new Set(parseShownBadges(event).flatMap(({ coordinate, awardId }) => [`a:${coordinate}`, `e:${awardId}`]));
  return event.tags.filter(([name, value]) => !pairs.has(`${name}:${value}`) && name !== 'client');
}

export function badgeRoute(badge: Pick<Badge, 'pubkey' | 'identifier'>): string {
  return `/${nip19.naddrEncode({ kind: BADGE_DEFINITION, pubkey: badge.pubkey, identifier: badge.identifier })}`;
}

/** A short identifier from a name: `Early Supporter` becomes `early-supporter`. Other letters are kept. */
export function badgeIdentifier(name: string): string {
  const slug = name.normalize('NFKC').toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return slug || `badge-${Date.now().toString(36)}`;
}

export const BADGE_LIMITS = { name: MAX_NAME, description: MAX_DESCRIPTION } as const;
