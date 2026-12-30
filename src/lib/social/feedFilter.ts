import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

import { ARTICLE_KIND } from '@/lib/social/articles';
import { COLOR_MOMENT } from '@/lib/social/colorMoment';
import { OBJECT_3D } from '@/lib/social/object3d';
import { OCARINA } from '@/lib/social/ocarina';
import { QUIZ, QUIZ_RESULT } from '@/lib/social/quiz';
import { isLibraryKind, MUSIC_TRACK, PLAYLIST } from '@/lib/social/library';
import { GENERIC_REPOST, isPostKind, NOTE, REPOST } from '@/lib/social/notes';
import { EMOJI_PACK_KIND } from '@/lib/social/notificationTarget';
import { FILE, THREAD, VOICE } from '@/lib/social/postKinds';
import { THEME_DEFINITION } from '@/lib/social/themes';
import { t } from '@/lib/i18n';

/**
 * Feeds people put together themselves: tabs on a profile (kind 16769) and tabs on Home. Both
 * keep a feed as a Nostr filter in JSON, where `$me` and `$follows` stand for people.
 */
export const PROFILE_TABS = 16769;
export const MAX_PROFILE_TABS = 10;
export const MAX_OWN_FEEDS = 12;
export const MAX_FEED_NAME = 40;
const MAX_FILTER = 40_000;
const MAX_VALUES = 500;

export const ME = '$me';
export const FOLLOWS = '$follows';
export const LOVED = '$loved';

/** The kinds of post a feed can be made of, as they are offered. */
export const FEED_PARTS = {
  posts: [NOTE], reposts: [REPOST, GENERIC_REPOST], photos: [20], videos: [21, 22], articles: [ARTICLE_KIND], polls: [1068],
  voice: [VOICE], threads: [THREAD], goals: [9041], files: [FILE], packs: [EMOJI_PACK_KIND], looks: [THEME_DEFINITION], music: [MUSIC_TRACK, PLAYLIST], quizzes: [QUIZ, QUIZ_RESULT], colors: [COLOR_MOMENT], objects: [OBJECT_3D], ocarina: [OCARINA],
} as const satisfies Record<string, readonly number[]>;
export type FeedPart = keyof typeof FEED_PARTS;
export const FEED_PART_IDS = Object.keys(FEED_PARTS) as FeedPart[];
const ALL_KINDS: number[] = Object.values(FEED_PARTS).flat();

export function partLabel(part: FeedPart | 'replies'): string {
  switch (part) {
    case 'posts': return t('Posts');
    case 'replies': return t('Replies');
    case 'reposts': return t('Reposts');
    case 'photos': return t('Photos');
    case 'videos': return t('Videos');
    case 'articles': return t('Articles');
    case 'polls': return t('Polls');
    case 'voice': return t('Voice notes');
    case 'threads': return t('Threads');
    case 'goals': return t('Zap goals');
    case 'files': return t('Files');
    case 'packs': return t('Emoji packs');
    case 'looks': return t('Looks');
    case 'music': return t('Music');
    case 'quizzes': return t('Quizzes');
    case 'colors': return t('Colors');
    case 'objects': return t('3D objects');
    case 'ocarina': return t('Ocarina songs');
  }
}

/** What feeds know how to draw. */
export const isFeedKind = (kind: number): boolean => ALL_KINDS.includes(kind) || isPostKind(kind) || isLibraryKind(kind);

/** What Home can leave out. Plain posts always show. */
export const HIDEABLE = ['replies', 'reposts', 'photos', 'videos', 'articles', 'polls', 'voice', 'threads', 'goals', 'files', 'packs', 'looks', 'music', 'quizzes', 'colors', 'objects', 'ocarina'] as const;
export type HiddenPart = (typeof HIDEABLE)[number];

/** The part of Home a post belongs to, when it is one that can be left out. */
export const hiddenPartOf = (event: Pick<NostrEvent, 'kind'>): HiddenPart | undefined =>
  HIDEABLE.find((part) => part !== 'replies' && (FEED_PARTS[part] as readonly number[]).includes(event.kind));

/** The saved choice is one line, "reposts,polls". */
export const readHidden = (value: string): HiddenPart[] => {
  const named = value.split(',');
  return HIDEABLE.filter((part) => named.includes(part));
};
export const hiddenKinds = (parts: readonly HiddenPart[]): ReadonlySet<number> => new Set(parts.flatMap((part): readonly number[] => part === 'replies' ? [] : FEED_PARTS[part]));

/** A filter someone wrote, with only what a relay can be asked for and nothing oversized. */
export function readFeedFilter(json: string): NostrFilter | undefined {
  if (json.length > MAX_FILTER) return undefined;
  let source: unknown;
  try {
    source = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) return undefined;
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === 'kinds') {
      if (!Array.isArray(value)) return undefined;
      clean.kinds = [...new Set(value.filter((kind): kind is number => Number.isInteger(kind) && kind >= 0 && kind <= 65535))].slice(0, 50);
    } else if (key === 'ids' || key === 'authors' || /^#[a-zA-Z]$/.test(key)) {
      // An asked-for list that can't be read must not turn into "from anyone".
      if (!Array.isArray(value)) return undefined;
      clean[key] = [...new Set(value.filter((item): item is string => typeof item === 'string' && !!item && item.length <= 500))].slice(0, MAX_VALUES);
    } else if (key === 'since' || key === 'until') {
      if (Number.isInteger(value) && (value as number) >= 0) clean[key] = value;
    } else if (key === 'search') {
      if (typeof value === 'string' && value.trim()) clean.search = value.trim().slice(0, 200);
    }
  }
  return clean as NostrFilter;
}

/** A name in a filter that stands for values of an event's tags. */
export interface FeedVariable { name: string; tag: string; pointer: string }

/** What `$follows` means when nobody says otherwise: the people the feed's owner follows. */
export const FOLLOWS_VARIABLE: FeedVariable = { name: FOLLOWS, tag: 'p', pointer: `a:3:${ME}:` };

/** People on the owner's love list (kind 15683). */
export const LOVED_VARIABLE: FeedVariable = { name: LOVED, tag: 'p', pointer: `a:15683:${ME}:` };
/** Names every feed may use without saying what they mean. */
export const KNOWN_VARIABLES: readonly FeedVariable[] = [FOLLOWS_VARIABLE, LOVED_VARIABLE];

export interface ProfileTab {
  label: string;
  /** As its author wrote it, so saving another tab never changes this one. */
  json: string;
  filter: NostrFilter;
}

export const cleanFeedName = (value: string): string => [...value.replace(/\s+/gu, ' ').trim()].slice(0, MAX_FEED_NAME).join('');

/** The tabs a kind 16769 event names, in its order. Ones that can't be read are left out. */
export function readProfileTabs(tags: readonly string[][]): { tabs: ProfileTab[]; variables: FeedVariable[] } {
  const tabs: ProfileTab[] = [];
  const variables: FeedVariable[] = [];
  for (const [name, first = '', second = '', third = ''] of tags) {
    if (name === 'tab' && tabs.length < MAX_PROFILE_TABS) {
      const label = cleanFeedName(first);
      const filter = readFeedFilter(second);
      if (label && filter && !tabs.some((tab) => tab.label === label)) tabs.push({ label, json: second, filter });
    }
    if (name === 'var' && first !== ME && /^\$[\w-]{1,40}$/.test(first) && second && third && variables.length < 20) variables.push({ name: first, tag: second, pointer: third });
  }
  return { tabs, variables };
}

export function profileTabTags(tabs: readonly Pick<ProfileTab, 'label' | 'json'>[], variables: readonly FeedVariable[]): string[][] {
  const known = [...KNOWN_VARIABLES.filter(({ name }) => !variables.some((variable) => variable.name === name)), ...variables];
  return [
    ...known.filter(({ name }) => tabs.some(({ json }) => json.includes(name))).map(({ name, tag, pointer }) => ['var', name, tag, pointer]),
    ...tabs.map(({ label, json }) => ['tab', label, json]),
    ['alt', 'Custom profile tabs'],
  ];
}

/** Every `$name` a filter uses, besides its owner. */
export function variablesIn(filter: NostrFilter): string[] {
  const names = Object.values(filter).flatMap((value) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.startsWith('$')) : []);
  return [...new Set(names)].filter((name) => name !== ME);
}

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * The filter with people in place of names, or undefined when it can match nothing: a list that
 * came out empty must never be asked for as "everyone".
 */
export function resolveFeedFilter(filter: NostrFilter, owner: string | undefined, values: ReadonlyMap<string, readonly string[]>): NostrFilter | undefined {
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(filter)) {
    if (!Array.isArray(value) || key === 'kinds') {
      resolved[key] = value;
      continue;
    }
    const people = key === 'authors' || key === 'ids' || key === '#p' || key === '#e';
    const list = [...new Set((value as string[]).flatMap((item) => item === ME ? owner ?? [] : item.startsWith('$') ? values.get(item) ?? [] : item))]
      .filter((item) => !people || HEX64.test(item));
    if (!list.length) return undefined;
    resolved[key] = list;
  }
  const kinds = (filter.kinds ?? ALL_KINDS).filter(isFeedKind);
  return kinds.length ? { ...resolved, kinds } as NostrFilter : undefined;
}

/** A feed as the editor shows it. */
export interface FeedForm {
  from: 'me' | 'follows' | 'loved' | 'people' | 'everyone';
  people: string[];
  /** Empty: every kind of post. */
  parts: FeedPart[];
  topics: string[];
  words: string;
  /** Only posts with a photo or video. */
  media: boolean;
  /** The most loved first, in place of the newest. */
  popular: boolean;
}

export const EMPTY_FEED: FeedForm = { from: 'me', people: [], parts: [], topics: [], words: '', media: false, popular: false };

const POPULAR = 'sort:hot';
const MEDIA = 'media:true';

export const topicsOf = (text: string): string[] => [...new Set(text.split(/[\s,،#]+/u).map((topic) => topic.toLowerCase()).filter((topic) => topic && topic.length <= 60))].slice(0, 20);

export function feedJson(form: FeedForm): string {
  const search = [form.words.replace(/\s+/g, ' ').trim(), form.media && MEDIA, form.popular && POPULAR].filter(Boolean).join(' ');
  const parts = form.parts.length ? FEED_PART_IDS.filter((part) => form.parts.includes(part)) : FEED_PART_IDS;
  return JSON.stringify({
    kinds: parts.flatMap((part): readonly number[] => FEED_PARTS[part]),
    ...(form.from === 'me' ? { authors: [ME] } : form.from === 'follows' ? { authors: [FOLLOWS] } : form.from === 'loved' ? { authors: [LOVED] } : form.from === 'people' ? { authors: form.people } : {}),
    ...(form.topics.length ? { '#t': form.topics } : {}),
    ...(search ? { search } : {}),
  });
}

/** The editor's view of a filter, or undefined for one made elsewhere that says more than the editor can. */
export function feedForm(filter: NostrFilter): FeedForm | undefined {
  if (Object.keys(filter).some((key) => !['kinds', 'authors', '#t', 'search'].includes(key))) return undefined;
  const kinds = filter.kinds ?? ALL_KINDS;
  const parts = FEED_PART_IDS.filter((part) => FEED_PARTS[part].some((kind) => kinds.includes(kind)));
  if (kinds.some((kind) => !ALL_KINDS.includes(kind)) || parts.some((part) => FEED_PARTS[part].some((kind) => !kinds.includes(kind) && kind !== GENERIC_REPOST))) return undefined;
  const { authors } = filter;
  const from = !authors ? 'everyone' : authors.length === 1 && authors[0] === ME ? 'me' : authors.length === 1 && authors[0] === FOLLOWS ? 'follows' : authors.length === 1 && authors[0] === LOVED ? 'loved' : 'people';
  if (from === 'people' && authors!.some((author) => !HEX64.test(author))) return undefined;
  const words = (filter.search ?? '').split(/\s+/).filter(Boolean);
  const asked = words.filter((word) => word !== MEDIA && word !== POPULAR);
  if (asked.some((word) => /^[a-z]+:\S/i.test(word))) return undefined;
  return {
    from, people: from === 'people' ? authors! : [], parts: parts.length === FEED_PART_IDS.length ? [] : parts,
    topics: filter['#t'] ?? [], words: asked.join(' '), media: words.includes(MEDIA), popular: words.includes(POPULAR),
  };
}

export const isPopular = (filter: NostrFilter): boolean => /(?:^|\s)sort:\w+/.test(filter.search ?? '');

/** A feed the person made for Home. */
export interface OwnFeed { id: string; name: string; filter: string }

export function isOwnFeed(value: unknown): value is OwnFeed {
  if (!value || typeof value !== 'object') return false;
  const { id, name, filter } = value as Record<string, unknown>;
  return typeof id === 'string' && /^own-[a-z0-9]{1,20}$/.test(id) && typeof name === 'string' && !!name && name.length <= MAX_FEED_NAME * 2
    && typeof filter === 'string' && !!readFeedFilter(filter);
}
