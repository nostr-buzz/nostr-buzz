/**
 * NIP-51 lists: bookmarks (kind 10003, one per account), people lists (follow sets, kind
 * 30000, one per `d`) and follow packs (starter packs, kind 39089, one per `d`). Only public
 * tags are read and written; any private part in `content` and any tag this app doesn't know
 * is kept as it was.
 */
import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { locale, t, tf } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';
import { addressOf, isAddressable, isReplaceable, parseAddress } from '@/lib/social/library';
import { CLOSE_FRIENDS_D } from '@/lib/social/storyPrivacy';

export const BOOKMARKS = 10003;
/** Posts someone keeps at the top of their profile (NIP-51 pinned notes). */
export const PINS = 10001;
export const INTERESTS = 10015;
export const PEOPLE_LIST = 30000;
/** A named set of people shared to be followed together (NIP-51 starter pack). */
export const FOLLOW_PACK = 39089;
/** The same, made for photo and video apps. Shown like any other pack. */
export const MEDIA_FOLLOW_PACK = 39092;
export const PACK_KINDS = [FOLLOW_PACK, MEDIA_FOLLOW_PACK];

export const isPack = (kind: number) => PACK_KINDS.includes(kind);

/** A hashtag without `#`: letters, marks, digits, `_` and `-`. */
export const HASHTAG = /^[\p{L}\p{M}\p{N}_-]{1,64}$/u;

const HEX = /^[0-9a-f]{64}$/;

/** Bookmarked post ids, oldest first (NIP-51 appends new items). */
export function bookmarkIds(event: NostrEvent | undefined): string[] {
  if (!event) return [];
  return [...new Set(event.tags.flatMap(([name, id]) => name === 'e' && id && HEX.test(id) ? [id] : []))];
}

/** What a bookmark list calls an event: its address when it can be edited, else its id. */
export const bookmarkKey = (event: Pick<NostrEvent, 'id' | 'pubkey' | 'kind' | 'tags'>): string =>
  isAddressable(event.kind) || isReplaceable(event.kind) ? addressOf(event) ?? event.id : event.id;

/** Bookmarked ids and addresses, oldest first. */
export function bookmarkKeys(event: NostrEvent | undefined): string[] {
  if (!event) return [];
  return [...new Set(event.tags.flatMap(([name, value]) => value && ((name === 'e' && HEX.test(value)) || (name === 'a' && parseAddress(value))) ? [value] : []))];
}

/** Followed hashtags in an interests list, lowercase, in list order. */
export function interestHashtags(event: NostrEvent | null | undefined): string[] {
  if (!event) return [];
  return [...new Set(event.tags.flatMap(([name, value]) => {
    const tag = name === 't' ? value?.trim().replace(/^#+/, '').toLowerCase() : undefined;
    return tag && HASHTAG.test(tag) ? [tag] : [];
  }))];
}

export interface PeopleList {
  kind: number;
  d: string;
  title: string;
  description?: string;
  /** A cover picture (packs), https only. */
  image?: string;
  members: string[];
  event: NostrEvent;
}

const tagValue = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1]?.trim() || undefined;

export function parsePeopleList(event: NostrEvent): PeopleList | null {
  if (event.kind !== PEOPLE_LIST && !isPack(event.kind)) return null;
  const d = tagValue(event, 'd');
  // The stories' close friends list is private and has a place of its own.
  if (!d || (event.kind === PEOPLE_LIST && d === CLOSE_FRIENDS_D)) return null;
  const members = [...new Set(event.tags.flatMap(([name, pubkey]) => name === 'p' && pubkey && HEX.test(pubkey) ? [pubkey] : []))];
  return {
    kind: event.kind,
    d,
    title: (tagValue(event, 'title') ?? tagValue(event, 'name') ?? d).slice(0, 80),
    description: tagValue(event, 'description')?.slice(0, 300),
    image: sanitizeUrl(tagValue(event, 'image')),
    members,
    event,
  };
}

/** Words that mark a pack as adult or shock content, which is never suggested. */
const ADULT = /\b(?:nsfw|porn\w*|xxx|nude\w*|onlyfans|hentai|18\+)|🔞/iu;

/** A pack marked or named as adult content. */
export function isAdultPack(pack: PeopleList): boolean {
  return pack.event.tags.some(([name]) => name === 'content-warning') || ADULT.test(`${pack.title} ${pack.description ?? ''}`);
}

/** A pack worth suggesting to someone who didn't ask for it: a real group, nothing adult. */
export function suggestablePack(pack: PeopleList): boolean {
  return pack.members.length >= 4 && pack.members.length <= 1000 && !isAdultPack(pack);
}

/** The newest event per address, for replaceable and addressable kinds. */
export function latestByAddress(events: readonly NostrEvent[]): NostrEvent[] {
  const newest = new Map<string, NostrEvent>();
  for (const event of events) {
    const key = `${event.kind}:${event.pubkey}:${event.tags.find(([name]) => name === 'd')?.[1] ?? ''}`;
    const current = newest.get(key);
    if (!current || event.created_at > current.created_at || (event.created_at === current.created_at && event.id < current.id)) newest.set(key, event);
  }
  return [...newest.values()];
}

/** Tags of a people list with a new title, description and members; other tags stay. */
export function peopleListTags(previous: string[][], { d, title, description, members }: {
  d: string;
  title: string;
  description?: string;
  members: string[];
}): string[][] {
  const kept = previous.filter(([name]) => !['d', 'title', 'description', 'p'].includes(name));
  return [
    ['d', d],
    ['title', title.trim().slice(0, 80)],
    ...(description?.trim() ? [['description', description.trim().slice(0, 300)]] : []),
    ...kept,
    ...[...new Set(members)].map(pubkey => ['p', pubkey]),
  ];
}

export function newListId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

/** A list's page, at its naddr like every other Nostr address in the app. */
export const listRoute = (pubkey: string, d: string, kind = PEOPLE_LIST) => `/${nip19.naddrEncode({ kind, pubkey, identifier: d })}`;

/** "1 person", "12 people". */
export function peopleCount(n: number): string {
  return n === 1 ? t('1 person') : tf('{n} people', { n: new Intl.NumberFormat(locale()).format(n) });
}
