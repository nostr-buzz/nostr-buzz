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
import { MUTE_LIST_KIND, mutedPubkeys, readMuteList, setPubkeyMuted } from '@/lib/blocklist';
import { nowSeconds } from '@/lib/dm/nip17';
import { uniqueRelays } from '@/lib/dm/relays';

export interface BlockListData {
  /** Newest mute list seen. Kept so a relay that doesn't answer never makes us overwrite it. */
  event?: NostrEvent;
  /** Everyone the user blocked (public and private items). */
  pubkeys: string[];
  /** The private part exists but this signer could not decrypt it right now. */
  unreadable: boolean;
}

const EMPTY: BlockListData = { pubkeys: [], unreadable: false };
const cacheKey = (pubkey: string) => `nostr-buzz:blocked:${pubkey}`;
const queryKey = (pubkey: string) => ['nostr', 'mute-list', pubkey] as const;
const editKey = ['nostr', 'edit-mute-list'] as const;
type BlockEdit = { pubkey: string; blocked: boolean };

function loadCache(pubkey: string): BlockListData | undefined {
  try {
    const raw = localStorage.getItem(cacheKey(pubkey));
    if (!raw) return undefined;
    const value = JSON.parse(raw) as Partial<BlockListData>;
    if (!Array.isArray(value.pubkeys) || !value.pubkeys.every((item) => typeof item === 'string')) return undefined;
    const event = value.event && isOwnList(value.event, pubkey) ? value.event : undefined;
    return { event, pubkeys: value.pubkeys, unreadable: false };
  } catch {
    return undefined;
  }
}

function saveCache(pubkey: string, data: BlockListData) {
  try {
    localStorage.setItem(cacheKey(pubkey), JSON.stringify({ event: data.event, pubkeys: data.pubkeys }));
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
      const pubkeys = unreadable && previous && previous.event?.id === latest?.id ? previous.pubkeys : mutedPubkeys(list);
      const data = { event: latest, pubkeys, unreadable };
      if (!unreadable) saveCache(me, data);
      return data;
    },
  });
  // Overlay queued edits on the confirmed list. Each failed edit drops out
  // independently, including when another block is still waiting to publish.
  const pending = useMutationState({
    filters: { mutationKey: editKey, status: 'pending' },
    select: mutation => ({ owner: mutation.options.mutationKey?.[2], edit: mutation.state.variables as BlockEdit }),
  });
  const data = useMemo(() => {
    if (!pending.length) return query.data;
    const confirmed = query.data ?? EMPTY;
    const pubkeys = new Set(confirmed.pubkeys);
    for (const { owner, edit } of pending) {
      if (owner !== me) continue;
      if (edit.blocked) pubkeys.add(edit.pubkey);
      else pubkeys.delete(edit.pubkey);
    }
    return { ...confirmed, pubkeys: [...pubkeys] };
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

/** Block / unblock with a toast for the result. Blocking should be confirmed first (see BlockDialog). */
export function useBlockActions() {
  const setBlocked = useSetBlocked();
  const run = (pubkey: string, blocked: boolean) =>
    void setBlocked.mutateAsync({ pubkey, blocked }).then(
      () => toast({ title: blocked ? t('Blocked') : t('Unblocked') }),
      (error: unknown) => toast({
        title: blocked ? t('Could not block') : t('Could not unblock'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      }),
    );

  return {
    block: (pubkey: string) => run(pubkey, true),
    unblock: (pubkey: string) => run(pubkey, false),
    pending: setBlocked.isPending,
  };
}

/** Block or unblock someone. Re-reads the newest list first so nothing else in it is lost. */
export function useSetBlocked() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();
  const relays = useListRelays();

  return useMutation({
    // One write at a time: each one builds on the list the previous one published.
    mutationKey: [...editKey, user?.pubkey],
    scope: { id: cacheKey(user?.pubkey ?? '') },
    mutationFn: async ({ pubkey, blocked }: BlockEdit): Promise<BlockListData> => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (pubkey === user.pubkey) throw new Error(t("You can't block yourself."));
      const nip44 = user.signer.nip44;
      if (!nip44) throw new Error(t("Your signer can't encrypt, so blocks can't be saved."));

      const events = await nostr.query([{ kinds: [MUTE_LIST_KIND], authors: [user.pubkey], limit: 1 }], {
        signal: AbortSignal.timeout(8000),
        relays,
      });
      const known = queryClient.getQueryData<BlockListData>(queryKey(user.pubkey))?.event ?? loadCache(user.pubkey)?.event;
      const latest = newest([...events, known], user.pubkey);
      const current = await readMuteList(latest, user.signer, user.pubkey);
      const { list, changed } = setPubkeyMuted(current, pubkey, blocked);
      if (!changed) return { event: latest, pubkeys: mutedPubkeys(list), unreadable: false };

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
      return { event, pubkeys: mutedPubkeys(list), unreadable: false };
    },
    onSuccess: async (data) => {
      if (!user) return;
      await queryClient.cancelQueries({ queryKey: queryKey(user.pubkey), exact: true });
      queryClient.setQueryData(queryKey(user.pubkey), data);
      saveCache(user.pubkey, data);
    },
  });
}
