import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useEditOwnList, useOwnList } from '@/hooks/useLists';
import { acceptSocialEvent, useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useSocialRelays } from '@/hooks/useSocial';
import { withClientTag } from '@/lib/clientTag';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { bookmarkIds } from '@/lib/social/lists';
import { rememberDeleted } from '@/lib/social/localDeletions';
import { isProbablySpam } from '@/lib/social/notes';
import {
  CHAT_CREATE, CHAT_HIDE, CHAT_LIST, CHAT_MESSAGE, CHAT_META, CHAT_MUTE, chatMessageTags, chatOf, hiddenInChats,
  parsePublicChat, type PublicChat,
} from '@/lib/social/publicChats';
import { queryRelays } from '@/lib/social/queryRelays';

type Pool = ReturnType<typeof useNostr>['nostr'];

/** Rooms by id, each with its maker's newest details. */
async function fetchChats(nostr: Pool, relays: string[], made: readonly NostrEvent[], signal: AbortSignal): Promise<PublicChat[]> {
  if (!made.length) return [];
  const updates = await queryRelays(nostr, relays, [{
    kinds: [CHAT_META], authors: [...new Set(made.map((event) => event.pubkey))], '#e': made.map((event) => event.id), limit: 500,
  }], signal);
  return made.flatMap((event) => parsePublicChat(event, updates) ?? []);
}

/** Rooms people wrote in lately, the liveliest first, then new ones. */
export function usePublicChatDirectory() {
  const { nostr } = useNostr();
  const relays = useSocialRelays();
  return useQuery({
    queryKey: ['public-chats', 'directory', relays],
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const recent = await queryRelays(nostr, relays, [{ kinds: [CHAT_MESSAGE], limit: 500 }, { kinds: [CHAT_CREATE], limit: 60 }], signal);
      // By people, not messages: one talkative bot does not make a room lively.
      const writers = new Map<string, Set<string>>();
      for (const event of recent) {
        const id = event.kind === CHAT_MESSAGE ? chatOf(event) : undefined;
        if (id) writers.set(id, (writers.get(id) ?? new Set()).add(event.pubkey));
      }
      const made = new Map(recent.filter((event) => event.kind === CHAT_CREATE).map((event) => [event.id, event]));
      const missing = [...writers.keys()].filter((id) => !made.has(id)).slice(0, 200);
      if (missing.length) {
        for (const event of await queryRelays(nostr, relays, [{ kinds: [CHAT_CREATE], ids: missing, limit: missing.length }], signal)) made.set(event.id, event);
      }
      const people = (chat: PublicChat) => writers.get(chat.id)?.size ?? 0;
      return (await fetchChats(nostr, relays, [...made.values()], signal))
        .filter((chat) => !isProbablySpam({ pubkey: chat.owner, content: `${chat.name} ${chat.about ?? ''}` }))
        .sort((a, b) => people(b) - people(a) || b.createdAt - a.createdAt);
    },
  });
}

/** The rooms the account keeps (NIP-51, kind 10005). */
export function useMyPublicChats() {
  const { nostr } = useNostr();
  const relays = useSocialRelays();
  const list = useOwnList(CHAT_LIST);
  const ids = useMemo(() => bookmarkIds(list.data ?? undefined), [list.data]);
  const chats = useQuery({
    queryKey: ['public-chats', 'mine', ids, relays],
    enabled: ids.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => fetchChats(nostr, relays, await queryRelays(nostr, relays, [{ kinds: [CHAT_CREATE], ids, limit: ids.length }], signal), signal),
  });
  return { ids, chats: ids.length ? chats.data ?? [] : [], isLoading: list.isLoading || chats.isLoading };
}

/** Keep a room in the account's list, or take it out. */
export function useKeepPublicChat() {
  const edit = useEditOwnList(CHAT_LIST);
  return useMutation({ mutationFn: ({ id, keep }: { id: string; keep: boolean }) => edit.mutateAsync({ item: ['e', id], add: keep }) });
}

export function usePublicChat(id: string | undefined, hints: string[]) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const relays = uniqueRelays([...hints, ...social]);
  return useQuery({
    queryKey: ['public-chats', 'chat', id, relays],
    enabled: !!id,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      if (!id) return null;
      const made = (await queryRelays(nostr, relays, [{ kinds: [CHAT_CREATE], ids: [id], limit: 1 }], signal)).find((event) => event.id === id);
      return made ? (await fetchChats(nostr, relays, [made], signal))[0] ?? null : null;
    },
  });
}

const none: string[] = [];

/** A room's messages, live, oldest first, without what the account hid. */
export function usePublicChatMessages(id: string | undefined, relays: string[]) {
  const me = useCurrentUser().user?.pubkey;
  const social = useSocialRelays(true);
  const live = useLiveSocialEvents(relays, id ? [{ kinds: [CHAT_MESSAGE], '#e': [id], limit: 200 }] : [], 400);
  const kept = useUndeleted(live.events, relays);
  const hiding = useLiveSocialEvents(me ? social : none, me ? [{ kinds: [CHAT_HIDE, CHAT_MUTE], authors: [me], limit: 500 }] : [], 500);
  const hides = useUndeleted(hiding.events, social);
  const messages = useMemo(() => {
    const hidden = hiddenInChats(hides, me);
    return kept
      .filter((event) => chatOf(event) === id && !hidden.messages.has(event.id) && !hidden.people.has(event.pubkey))
      .sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id));
  }, [kept, hides, me, id]);
  return { messages, isLoading: live.isLoading };
}

/** Write in a room, on the room's relays and the account's own. */
export function useSendPublicChatMessage(chat: PublicChat | undefined, relays: string[]) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  return useMutation({
    mutationFn: async ({ content, replyTo }: { content: string; replyTo?: NostrEvent }) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (!chat) throw new Error(t('Chat not found.'));
      const event = await user.signer.signEvent({
        kind: CHAT_MESSAGE, content, created_at: Math.floor(Date.now() / 1000),
        tags: withClientTag(chatMessageTags(chat, relays[0] ?? '', replyTo)),
      });
      await nostr.group(relays).event(event, { signal: AbortSignal.timeout(8000) });
      acceptSocialEvent(nostr, event);
      return event;
    },
  });
}

/** Hide a message or a person from the account's own view of public chats, and undo it. */
export function useHideInPublicChats() {
  const { nostr } = useNostr();
  const { mutateAsync: publish } = useNostrPublish();
  return useMutation({
    mutationFn: async (hide: { message: string } | { person: string } | { undo: NostrEvent }) => {
      if ('undo' in hide) {
        const { undo } = hide;
        const event = await publish({ kind: 5, content: '', tags: [['e', undo.id], ['k', String(undo.kind)]] });
        rememberDeleted([undo]);
        return event;
      }
      const event = await publish('message' in hide
        ? { kind: CHAT_HIDE, content: '', tags: [['e', hide.message]] }
        : { kind: CHAT_MUTE, content: '', tags: [['p', hide.person]] });
      acceptSocialEvent(nostr, event);
      return event;
    },
  });
}

/** Make a room, or change the details of one the account made. */
export function useSavePublicChat() {
  const { mutateAsync: publish } = useNostrPublish();
  const keep = useKeepPublicChat();
  const relays = useSocialRelays(true);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ chat, name, about }: { chat?: PublicChat; name: string; about: string }) => {
      const home = chat?.relays.length ? chat.relays : relays.slice(0, 3);
      const content = JSON.stringify({ ...chat?.raw, name, about, relays: home });
      const event = await publish(chat
        ? { kind: CHAT_META, content, tags: [['e', chat.id, home[0] ?? '', 'root']] }
        : { kind: CHAT_CREATE, content });
      if (!chat) await keep.mutateAsync({ id: event.id, keep: true }).catch(() => undefined);
      const saved = chat ? { ...chat, name, about: about || undefined } : parsePublicChat(event);
      if (!saved) throw new Error(t('Could not save'));
      queryClient.setQueriesData<PublicChat | null>({ queryKey: ['public-chats', 'chat', saved.id] }, saved);
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['public-chats'] }), 2000);
      return saved;
    },
  });
}
