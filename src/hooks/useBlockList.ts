import { t } from '@/lib/i18n';
import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useMemo } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { toast } from '@/hooks/useToast';
import { MUTE_LIST_KIND, type MuteTag, muteMatcher, mutedPubkeys, mutedTerms, mutedThreads, type MuteList, readMuteList, setMuted } from '@/lib/blocklist';
import { nowSeconds } from '@/lib/dm/nip17';
import { uniqueRelays } from '@/lib/dm/relays';
import { setTempBlock } from '@/lib/tempBlocks';

export interface BlockListData {
  /** Newest mute list seen. Kept so a relay that doesn't answer never makes us overwrite it. */
  event?: NostrEvent;
  /** Everyone the user blocked (public and private items). */
  pubkeys: string[];
  /** Muted words and phrases, lowercase. */
  words: string[];
  /** Muted hashtags, lowercase and without `#`. */
  hashtags: string[];
  /** Muted threads: the id of each thread's first post. */
  threads: string[];
  /** The private part exists but this signer could not decrypt it right now. */
  unreadable: boolean;
}

const EMPTY: BlockListData = { pubkeys: [], words: [], hashtags: [], threads: [], unreadable: false };
const cacheKey = (pubkey: string) => `nostr-buzz:blocked:${pubkey}`;
const queryKey = (pubkey: string) => ['nostr', 'mute-list', pubkey] as const;
const editKey = ['nostr', 'edit-mute-list'] as const;
type MuteEdit = { tag: MuteTag; value: string; muted: boolean };

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

function listData(event: NostrEvent | undefined, list: MuteList): BlockListData {
  return { event, pubkeys: mutedPubkeys(list), ...mutedTerms(list), threads: mutedThreads(list), unreadable: false };
}

function loadCache(pubkey: string): BlockListData | undefined {
  try {
    const raw = localStorage.getItem(cacheKey(pubkey));
    if (!raw) return undefined;
    const value = JSON.parse(raw) as Partial<BlockListData>;
    if (!Array.isArray(value.pubkeys) || !value.pubkeys.every((item) => typeof item === 'string')) return undefined;
    const event = value.event && isOwnList(value.event, pubkey) ? value.event : undefined;
    return { event, pubkeys: value.pubkeys, words: strings(value.words), hashtags: strings(value.hashtags), threads: strings(value.threads), unreadable: false };
  } catch {
    return undefined;
  }
}

function saveCache(pubkey: string, data: BlockListData) {
  try {
    localStorage.setItem(cacheKey(pubkey), JSON.stringify({ event: data.event, pubkeys: data.pubkeys, words: data.words, hashtags: data.hashtags, threads: data.threads }));
  } catch {
    // Storage full or blocked: the list still comes from relays.
  }
}

function isOwnList(event: NostrEvent, pubkey: string): boolean {
  return event.kind === MUTE_LIST_KIND && event.pubkey === pubkey && verifyEvent(event);
}

function newest(events: (NostrEvent | undefined)[], pubkey: string): NostrEvent | undefined {
  return events
    .filter((event): event is NostrEvent => !!event && isOwnList(event, pubkey))
    .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))[0];
}

function useListRelays() {
  const discovery = useDiscoveryRelays();
  const { config } = useAppContext();
  return useMemo(
    () => uniqueRelays([...config.relayMetadata.relays.filter((relay) => relay.write).map((relay) => relay.url), ...discovery]),
    [config.relayMetadata, discovery],
  );
}

/** The signed-in user's block list (NIP-51 mute list). Cached on the device so it applies at once. */
export function useBlockList() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();
  const relays = useListRelays();
  const me = user?.pubkey ?? '';

  const query = useQuery({
    queryKey: queryKey(me),
    enabled: !!user,
    initialData: () => (me ? loadCache(me) : undefined),
    initialDataUpdatedAt: 0,
    staleTime: 10 * 60 * 1000,
    queryFn: async ({ signal }): Promise<BlockListData> => {
      if (!user) return EMPTY;
      const events = await nostr.query([{ kinds: [MUTE_LIST_KIND], authors: [me], limit: 1 }], {
        signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
        relays,
      });
      const previous = queryClient.getQueryData<BlockListData>(queryKey(me));
      const latest = newest([...events, previous?.event], me);
      const list = await readMuteList(latest, user.signer, me);
      signal.throwIfAborted();
      const unreadable = list.privateTags === undefined;
      // Can't decrypt right now (e.g. a remote signer is offline): keep what we knew for this same list.
      const keep = unreadable && previous && previous.event?.id === latest?.id ? previous : undefined;
      const data: BlockListData = keep
        ? { ...keep, words: keep.words ?? [], hashtags: keep.hashtags ?? [], threads: keep.threads ?? [], unreadable }
        : { ...listData(latest, list), unreadable };
      if (!unreadable) saveCache(me, data);
      return data;
    },
  });
  // Overlay queued edits on the confirmed list. Each failed edit drops out
  // independently, including when another block is still waiting to publish.
  const pending = useMutationState({
    filters: { mutationKey: editKey, status: 'pending' },
    select: mutation => ({ owner: mutation.options.mutationKey?.[2], edit: mutation.state.variables as MuteEdit }),
  });
  const data = useMemo(() => {
    if (!pending.length) return query.data;
    const confirmed = query.data ?? EMPTY;
    const items = { p: new Set(confirmed.pubkeys), word: new Set(confirmed.words), t: new Set(confirmed.hashtags), e: new Set(confirmed.threads) };
    for (const { owner, edit } of pending) {
      if (owner !== me || !edit) continue;
      if (edit.muted) items[edit.tag].add(edit.value);
      else items[edit.tag].delete(edit.value);
    }
    return { ...confirmed, pubkeys: [...items.p], words: [...items.word], hashtags: [...items.t], threads: [...items.e] };
  }, [query.data, pending, me]);
  return { ...query, data };
}

/** Pubkeys the user blocked, as a set. */
export function useBlockedSet(): ReadonlySet<string> {
  const { data } = useBlockList();
  const pubkeys = data?.pubkeys;
  return useMemo(() => new Set(pubkeys ?? []), [pubkeys]);
}

export function useIsBlocked(pubkey: string | undefined): boolean {
  const blocked = useBlockedSet();
  return !!pubkey && blocked.has(pubkey);
}

/** Threads the user muted (ids of their first posts), as a set. */
export function useMutedThreads(): ReadonlySet<string> {
  const { data } = useBlockList();
  const threads = data?.threads;
  return useMemo(() => new Set(threads ?? []), [threads]);
}

/** Mute or unmute a thread: replies and mentions in it stop showing in notifications. */
export function useMuteThread() {
  const edit = useEditMuteList();
  return (rootId: string, muted: boolean) => void edit.mutateAsync({ tag: 'e', value: rootId, muted }).then(
    () => toast({ title: muted ? t('Thread muted') : t('Thread unmuted') }),
    (error: unknown) => toast({
      title: muted ? t('Could not mute') : t('Could not unmute'),
      description: error instanceof Error ? error.message : undefined,
      variant: 'destructive',
    }),
  );
}

/** Muted words and hashtags. */
export function useMutedTerms(): { words: readonly string[]; hashtags: readonly string[] } {
  const { data } = useBlockList();
  return useMemo(() => ({ words: data?.words ?? [], hashtags: data?.hashtags ?? [] }), [data?.words, data?.hashtags]);
}

/** A test for posts that use a muted word or hashtag; `undefined` when nothing is muted. */
export function useMuteMatcher() {
  const { words, hashtags } = useMutedTerms();
  return useMemo(() => muteMatcher(words, hashtags), [words, hashtags]);
}

/** Mute or unmute a word or hashtag, with a toast if it fails. */
export function useMuteTermActions() {
  const edit = useEditMuteList();
  const run = (tag: 't' | 'word', value: string, muted: boolean) => edit.mutateAsync({ tag, value, muted }).then(
    () => true,
    (error: unknown) => {
      toast({
        title: muted ? t('Could not mute') : t('Could not unmute'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
      return false;
    },
  );
  return {
    mute: (tag: 't' | 'word', value: string) => run(tag, value, true),
    unmute: (tag: 't' | 'word', value: string) => run(tag, value, false),
  };
}

/** Block / unblock with a toast for the result. Blocking should be confirmed first (see BlockDialog). */
export function useBlockActions() {
  const setBlocked = useEditMuteList();
  const me = useCurrentUser().user?.pubkey;
  /** `until` (seconds) makes the block temporary: it is lifted when that time comes. */
  const run = (pubkey: string, blocked: boolean, until?: number) =>
    void setBlocked.mutateAsync({ tag: 'p', value: pubkey, muted: blocked }).then(
      () => {
        if (me) setTempBlock(me, pubkey, blocked ? until : undefined);
        toast({ title: blocked ? t('Blocked') : t('Unblocked') });
      },
      (error: unknown) => toast({
        title: blocked ? t('Could not block') : t('Could not unblock'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      }),
    );

  return {
    block: (pubkey: string, until?: number) => run(pubkey, true, until),
    unblock: (pubkey: string) => run(pubkey, false),
    pending: setBlocked.isPending,
  };
}

/** Change one item of the mute list. Re-reads the newest list first so nothing else in it is lost. */
export function useEditMuteList() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();
  const relays = useListRelays();

  return useMutation({
    // One write at a time: each one builds on the list the previous one published.
    mutationKey: [...editKey, user?.pubkey],
    scope: { id: cacheKey(user?.pubkey ?? '') },
    mutationFn: async ({ tag, value, muted }: MuteEdit): Promise<BlockListData> => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (tag === 'p' && value === user.pubkey) throw new Error(t("You can't block yourself."));
      const nip44 = user.signer.nip44;
      if (!nip44) throw new Error(t("Your signer can't encrypt, so blocks can't be saved."));

      const events = await nostr.query([{ kinds: [MUTE_LIST_KIND], authors: [user.pubkey], limit: 1 }], {
        signal: AbortSignal.timeout(8000),
        relays,
      });
      const known = queryClient.getQueryData<BlockListData>(queryKey(user.pubkey))?.event ?? loadCache(user.pubkey)?.event;
      const latest = newest([...events, known], user.pubkey);
      const current = await readMuteList(latest, user.signer, user.pubkey);
      const { list, changed } = setMuted(current, tag, value, muted);
      if (!changed) return listData(latest, list);

      const privateTags = list.privateTags ?? [];
      const content = privateTags.length > 0 ? await nip44.encrypt(user.pubkey, JSON.stringify(privateTags)) : '';
      const event = await user.signer.signEvent({
        kind: MUTE_LIST_KIND,
        content,
        tags: list.publicTags,
        // Always newer than the list it replaces, even if this device's clock is behind.
        created_at: Math.max(nowSeconds(), (latest?.created_at ?? 0) + 1),
      });
      await nostr.event(event, { relays, signal: AbortSignal.timeout(10_000) });
      return listData(event, list);
    },
    onSuccess: async (data) => {
      if (!user) return;
      await queryClient.cancelQueries({ queryKey: queryKey(user.pubkey), exact: true });
      queryClient.setQueryData(queryKey(user.pubkey), data);
      saveCache(user.pubkey, data);
    },
  });
}
