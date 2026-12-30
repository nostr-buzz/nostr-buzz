import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useSocialRelays } from '@/hooks/useSocial';
import { t } from '@/lib/i18n';
import { rememberDeleted } from '@/lib/social/localDeletions';
import {
  BOOKMARKS,
  bookmarkIds,
  bookmarkKey,
  bookmarkKeys,
  INTERESTS,
  interestHashtags,
  latestByAddress,
  newListId,
  PEOPLE_LIST,
  type PeopleList,
  parsePeopleList,
  peopleListTags,
  PINS,
} from '@/lib/social/lists';
import { isAddressable, parseAddress } from '@/lib/social/library';
import { queryRelays } from '@/lib/social/queryRelays';

const ownListKey = (kind: number, pubkey: string) => ['social', 'own-list', kind, pubkey] as const;
const listsKey = (pubkey: string, kind: number) => ['social', 'people-lists', pubkey, kind] as const;

const newer = (a: NostrEvent | null | undefined, b: NostrEvent | null | undefined): NostrEvent | null =>
  !a ? b ?? null : !b ? a : b.created_at > a.created_at ? b : a;

/** The account's own list of a replaceable kind (bookmarks, interests), or null when it has none. */
export function useOwnList(kind: number) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays(true);
  return useQuery({
    queryKey: ownListKey(kind, user?.pubkey ?? ''),
    enabled: !!user,
    staleTime: 60_000,
    queryFn: async ({ signal }) => user
      ? latestByAddress(await queryRelays(nostr, relays, [{ kinds: [kind], authors: [user.pubkey], limit: 5 }], signal))[0] ?? null
      : null,
  });
}

/**
 * Add or take out one item of the account's own list. The list is read fresh first, so a change
 * from another app is kept, and edits run one at a time, each on top of the last.
 */
export function useEditOwnList(kind: number) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays(true);
  const { mutateAsync: publish } = useNostrPublish();
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: `own-list:${kind}:${user?.pubkey ?? ''}` },
    mutationFn: async ({ item: [name, value], add }: { item: [string, string]; add: boolean }) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      const found = latestByAddress(await queryRelays(nostr, relays, [{ kinds: [kind], authors: [user.pubkey], limit: 5 }], AbortSignal.timeout(6000)))[0];
      const base = newer(found, queryClient.getQueryData<NostrEvent | null>(ownListKey(kind, user.pubkey)));
      const tags = base?.tags ?? [];
      const same = ([key, other]: string[]) => key === name && other?.toLowerCase() === value.toLowerCase();
      // Already as asked (changed on another device, say): nothing to publish.
      if (tags.some(same) === add) return base;
      return publish({ kind, content: base?.content ?? '', tags: add ? [...tags, [name, value]] : tags.filter(tag => !same(tag)) });
    },
    onSuccess: (event) => {
      if (user && event) queryClient.setQueryData(ownListKey(kind, user.pubkey), event);
    },
  });
}

/**
 * Change the account's own list by its tags (`change`: the tags as they are, the tags to keep),
 * read fresh first like `useEditOwnList`. Nothing is published when nothing changes.
 */
export function useChangeOwnList(kind: number) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays(true);
  const { mutateAsync: publish } = useNostrPublish();
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: `own-list:${kind}:${user?.pubkey ?? ''}` },
    mutationFn: async (change: (tags: string[][]) => string[][]) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      const found = latestByAddress(await queryRelays(nostr, relays, [{ kinds: [kind], authors: [user.pubkey], limit: 5 }], AbortSignal.timeout(6000)))[0];
      const base = newer(found, queryClient.getQueryData<NostrEvent | null>(ownListKey(kind, user.pubkey)));
      const tags = base?.tags ?? [];
      const next = change(tags);
      if (JSON.stringify(next) === JSON.stringify(tags)) return base;
      return publish({ kind, content: base?.content ?? '', tags: next });
    },
    onSuccess: (event) => {
      if (user && event) queryClient.setQueryData(ownListKey(kind, user.pubkey), event);
    },
  });
}

/** The account's bookmark list (kind 10003), or null when it has none. */
export function useBookmarkList() {
  return useOwnList(BOOKMARKS);
}

/** What is bookmarked, by `bookmarkKey`. */
export function useBookmarkKeys(): ReadonlySet<string> {
  const { data } = useBookmarkList();
  return useMemo(() => new Set(bookmarkKeys(data ?? undefined)), [data]);
}

/** Bookmark a post, or take the bookmark off. */
export function useSetBookmark() {
  const edit = useEditOwnList(BOOKMARKS);
  return useMutation({
    mutationFn: ({ key, save }: { key: string; save: boolean }) => edit.mutateAsync({ item: [key.includes(':') ? 'a' : 'e', key], add: save }),
  });
}

/**
 * The post someone pinned to their profile: the newest entry of their pin list (kind 10001).
 * Only the person's own list counts, so nobody else can pin a post to it.
 */
export function usePinnedId(pubkey: string): string | undefined {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays();
  const mine = user?.pubkey === pubkey;
  // One's own list comes from the cache that pinning writes to, so the change shows at once.
  const own = useOwnList(PINS);
  const theirs = useQuery({
    queryKey: ['social', 'pins', pubkey, relays],
    enabled: !mine,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) =>
      latestByAddress(await queryRelays(nostr, relays, [{ kinds: [PINS], authors: [pubkey], limit: 5 }], signal))[0] ?? null,
  });
  const list = mine ? own.data : theirs.data;
  return useMemo(() => bookmarkIds(list ?? undefined).at(-1), [list]);
}

/** Pin one of the account's posts to its profile, or take the pin off. */
export function useSetPin() {
  const edit = useEditOwnList(PINS);
  return useMutation({
    mutationFn: ({ id, pin }: { id: string; pin: boolean }) => edit.mutateAsync({ item: ['e', id], add: pin }),
  });
}

/** Hashtags the account follows (NIP-51 interests, kind 10015). */
export function useFollowedTopics(): string[] {
  const { data } = useOwnList(INTERESTS);
  return useMemo(() => interestHashtags(data), [data]);
}

/** Follow a hashtag, or stop following it. */
export function useFollowTopic() {
  const edit = useEditOwnList(INTERESTS);
  return useMutation({
    mutationFn: ({ tag, follow }: { tag: string; follow: boolean }) => edit.mutateAsync({ item: ['t', tag.toLowerCase()], add: follow }),
  });
}

/** Bookmarked posts, newest saved first. */
export function useBookmarkedPosts() {
  const { nostr } = useNostr();
  const relays = useSocialRelays();
  const list = useBookmarkList();
  const keys = useMemo(() => bookmarkKeys(list.data ?? undefined).reverse().slice(0, 300), [list.data]);
  const posts = useQuery({
    queryKey: ['social', 'bookmarked-posts', keys.join(','), relays],
    enabled: keys.length > 0,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<NostrEvent[]> => {
      const ids = keys.filter((key) => !key.includes(':'));
      const addresses = keys.flatMap((key) => parseAddress(key) ?? []);
      // One question for each author and kind, however many of theirs are saved.
      const groups = new Map<string, { kinds: number[]; authors: string[]; '#d'?: string[] }>();
      for (const { kind, pubkey, identifier } of addresses) {
        const name = `${kind}:${pubkey}`;
        const group = groups.get(name) ?? { kinds: [kind], authors: [pubkey], ...(isAddressable(kind) && { '#d': [] }) };
        group['#d']?.push(identifier);
        groups.set(name, group);
      }
      const events = await queryRelays(nostr, relays, [...(ids.length ? [{ ids, limit: ids.length }] : []), ...groups.values()], signal);
      const byKey = new Map<string, NostrEvent>();
      for (const event of events) {
        const key = bookmarkKey(event);
        const known = byKey.get(key);
        if (!known || event.created_at > known.created_at) byKey.set(key, event);
      }
      return keys.flatMap((key) => byKey.get(key) ?? []);
    },
  });
  return { list, posts, count: keys.length };
}

/** Someone's people lists (follow sets), or their follow packs, newest first. */
export function usePeopleLists(pubkey: string | undefined, kind = PEOPLE_LIST) {
  const { nostr } = useNostr();
  const relays = useSocialRelays(true);
  const query = useQuery({
    queryKey: listsKey(pubkey ?? '', kind),
    enabled: !!pubkey,
    staleTime: 60_000,
    queryFn: async ({ signal }) => pubkey
      ? latestByAddress(await queryRelays(nostr, relays, [{ kinds: [kind], authors: [pubkey], limit: 200 }], signal))
      : [],
  });
  const kept = useUndeleted(query.data ?? [], relays);
  const lists = useMemo(() => kept.flatMap(event => parsePeopleList(event) ?? [])
    .sort((a, b) => b.event.created_at - a.event.created_at), [kept]);
  return { ...query, lists };
}

const hasD = (event: NostrEvent, d: string) => event.tags.some(([name, value]) => name === 'd' && value === d);

function useListWriter() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays(true);
  const { mutateAsync: publish } = useNostrPublish();
  const queryClient = useQueryClient();

  /** The list as it is on the relays now, or as this device last wrote it. */
  const fresh = async (kind: number, pubkey: string, d: string): Promise<NostrEvent | null> => {
    const found = latestByAddress(await queryRelays(nostr, relays, [{ kinds: [kind], authors: [pubkey], '#d': [d], limit: 3 }], AbortSignal.timeout(6000)))[0];
    const cached = queryClient.getQueryData<NostrEvent[]>(listsKey(pubkey, kind))?.find(event => hasD(event, d));
    return newer(found, cached);
  };

  const write = async (kind: number, d: string, change: (list: PeopleList | null) => { title: string; description?: string; members: string[] }) => {
    if (!user) throw new Error(t('You need to be logged in.'));
    const base = await fresh(kind, user.pubkey, d);
    const next = change(base ? parsePeopleList(base) : null);
    if (!next.title.trim()) throw new Error(t('Give the list a name.'));
    const event = await publish({ kind, content: base?.content ?? '', tags: peopleListTags(base?.tags ?? [], { d, ...next }) });
    queryClient.setQueryData<NostrEvent[]>(listsKey(user.pubkey, kind), (old = []) => [event, ...old.filter(item => !hasD(item, d))]);
    const list = parsePeopleList(event);
    if (!list) throw new Error(t('Could not save the list.'));
    return list;
  };

  return { user, write, publish, queryClient };
}

/** Create a list or a pack, or rename it. Members stay as they are on the relays unless given. */
export function useSavePeopleList(kind = PEOPLE_LIST) {
  const { write } = useListWriter();
  return useMutation({
    mutationFn: ({ d, title, description, members }: { d?: string; title: string; description?: string; members?: string[] }) =>
      write(kind, d ?? newListId(), current => ({ title, description, members: members ?? current?.members ?? [] })),
  });
}

/** Add someone to a list, or take them off. */
export function useToggleListMember() {
  const { write } = useListWriter();
  return useMutation({
    mutationFn: ({ list, pubkey, add }: { list: PeopleList; pubkey: string; add: boolean }) =>
      write(list.kind, list.d, current => {
        const members = (current ?? list).members.filter(key => key !== pubkey);
        return {
          title: current?.title ?? list.title,
          description: current?.description ?? list.description,
          members: add ? [...members, pubkey] : members,
        };
      }),
  });
}

export function useDeletePeopleList() {
  const { user, publish, queryClient } = useListWriter();
  return useMutation({
    mutationFn: async (list: PeopleList) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      await publish({ kind: 5, content: '', tags: [['e', list.event.id], ['a', `${list.kind}:${user.pubkey}:${list.d}`], ['k', String(list.kind)]] });
      rememberDeleted([list.event]);
      queryClient.setQueryData<NostrEvent[]>(listsKey(user.pubkey, list.kind), (old = []) => old.filter(event => !hasD(event, list.d)));
    },
  });
}
