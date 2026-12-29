import type { NostrEvent } from '@nostrify/nostrify';

/** The eight favourite people of an account, in their order (kind 18678). */
export const TOP_PEOPLE = 18678;
/** The people an account truly loves (kind 15683). */
export const LOVE_LIST = 15683;
export type CloseKind = typeof TOP_PEOPLE | typeof LOVE_LIST;

export const MAX_TOP = 8;
const MAX_LOVED = 500;
const HEX64 = /^[0-9a-f]{64}$/;

export const maxPeople = (kind: number): number => kind === TOP_PEOPLE ? MAX_TOP : MAX_LOVED;

/** Who a list names, in its order, each once. */
export function closePeople(event: NostrEvent | null | undefined): string[] {
  if (!event || (event.kind !== TOP_PEOPLE && event.kind !== LOVE_LIST)) return [];
  return [...new Set(event.tags.flatMap(([name, key]) => name === 'p' && key && HEX64.test(key) ? [key] : []))].slice(0, maxPeople(event.kind));
}

/** The list's tags with other people in it; anything else another app put there stays. */
export function closePeopleTags(kind: CloseKind, before: readonly string[][], people: readonly string[]): string[][] {
  return [
    ...before.filter(([name]) => !['p', 'alt', 'client'].includes(name)),
    ...[...new Set(people)].slice(0, maxPeople(kind)).map((key) => ['p', key]),
    ['alt', kind === TOP_PEOPLE ? "Top 8: this user's eight favorite people, in order" : 'Love list: the people this user truly loves'],
  ];
}
