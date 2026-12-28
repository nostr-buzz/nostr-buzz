import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { nip19 } from 'nostr-tools';
import { useEffect, useMemo, useState } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useChangeOwnList, useOwnList } from '@/hooks/useLists';
import { t } from '@/lib/i18n';
import {
  GROUP_ADMINS, GROUP_CHAT, GROUP_CREATE, GROUP_DELETE, GROUP_DELETE_EVENT, GROUP_EDIT, GROUP_INVITE, GROUP_JOIN, GROUP_LEAVE, GROUP_LIST, GROUP_MEMBERS, GROUP_META,
  GROUP_PUT_USER, GROUP_REMOVE_USER, groupEditTags, type GroupRef, groupKey, groupPeople, groupRelay, membership, newGroupId,
  parseGroup, parseGroupList, previousTag, type RelayGroup, withoutDeleted,
} from '@/lib/social/relayGroups';

const now = () => Math.floor(Date.now() / 1000);
const latest = (events: NostrEvent[], kind: number) =>
  events.filter((event) => event.kind === kind).sort((a, b) => b.created_at - a.created_at)[0];

/** The relay's own key (NIP-11 `self`): only it signs its groups' names and member lists. */
function relaySelf(queryClient: QueryClient, relay: string, signal: AbortSignal): Promise<string | null> {
  return queryClient.fetchQuery({
    queryKey: ['relay-groups', 'self', relay],
    staleTime: 24 * 60 * 60_000,
    queryFn: async () => {
      try {
        const response = await fetch(relay.replace(/^wss:/, 'https:'), {
          headers: { Accept: 'application/nostr+json' },
          signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
        });
        const info: unknown = await response.json();
        const self = info && typeof info === 'object' ? (info as Record<string, unknown>).self : undefined;
        return typeof self === 'string' && /^[0-9a-f]{64}$/.test(self) ? self : null;
      } catch {
        return null;
      }
    },
  });
}

/** Groups saved in the account's list (NIP-51, kind 10009). */
export function useMyRelayGroups() {
  const list = useOwnList(GROUP_LIST);
  const groups = useMemo(() => parseGroupList(list.data ?? undefined), [list.data]);
  return { groups, isLoading: list.isLoading };
}

/** Keep a group in the account's list, or take it out. */
export function useKeepRelayGroup() {
  const change = useChangeOwnList(GROUP_LIST);
  return useMutation({
    mutationFn: ({ group, keep }: { group: GroupRef; keep: boolean }) => change.mutateAsync((tags) => {
      const same = ([key, id, relay]: string[]) => key === 'group' && id === group.id && groupRelay(relay) === group.relay;
      if (!keep) return tags.filter((tag) => !same(tag));
      return tags.some(same) ? tags : [...tags, ['group', group.id, group.relay, ...(group.name ? [group.name] : [])]];
    }),
  });
}

/** The groups a relay hosts and shows to anyone. */
export function useRelayGroupDirectory(relay: string | undefined) {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ['relay-groups', 'directory', relay],
    enabled: !!relay,
    retry: 1,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      if (!relay) return [];
      const self = await relaySelf(queryClient, relay, signal);
      const events = await nostr.relay(relay).query(
        [{ kinds: [GROUP_META], ...(self ? { authors: [self] } : {}), limit: 300 }],
        { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) },
      );
      const groups = new Map<string, RelayGroup>();
      for (const event of events) {
        const group = parseGroup(event, relay);
        const known = group && groups.get(group.id);
        if (group && (!known || known.createdAt < group.createdAt)) groups.set(group.id, group);
      }
      return [...groups.values()].sort((a, b) => b.createdAt - a.createdAt);
    },
  });
}

export interface GroupDetails {
  group?: RelayGroup;
  admins: string[];
  members: string[];
  /** Whether the account is in the group now. */
  member: boolean;
}

/** A group's name, admins and members, and whether the account is one of them. */
export function useRelayGroup(ref: GroupRef | undefined) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();
  const me = user?.pubkey;
  return useQuery({
    queryKey: ['relay-groups', 'group', ref?.relay, ref?.id, me],
    enabled: !!ref,
    retry: 1,
    staleTime: 60_000,
    queryFn: async ({ signal }): Promise<GroupDetails> => {
      if (!ref) return { admins: [], members: [], member: false };
      const self = await relaySelf(queryClient, ref.relay, signal);
      const filters: NostrFilter[] = [{ kinds: [GROUP_META, GROUP_ADMINS, GROUP_MEMBERS], '#d': [ref.id], ...(self ? { authors: [self] } : {}), limit: 9 }];
      if (me) filters.push({ kinds: [GROUP_PUT_USER, GROUP_REMOVE_USER], '#h': [ref.id], '#p': [me], limit: 20 });
      const events = await nostr.relay(ref.relay).query(filters, { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
      const meta = latest(events, GROUP_META);
      const admins = groupPeople(latest(events, GROUP_ADMINS));
      const members = groupPeople(latest(events, GROUP_MEMBERS));
      return { group: meta && parseGroup(meta, ref.relay), admins, members, member: membership(events, me, admins, members) };
    },
  });
}

export interface GroupChat {
  messages: NostrEvent[];
  loading: boolean;
  /** Why the relay won't show the messages (members only, say). */
  closed?: string;
  /** The relay hasn't answered (yet). */
  unreachable?: boolean;
}

/**
 * The group's chat, live: the latest messages, then new ones as they come. Asked again when
 * `member` changes, since a private group shows its messages to members only.
 */
export function useRelayGroupChat(ref: GroupRef | undefined, member = false): GroupChat {
  const { nostr } = useNostr();
  const key = ref ? groupKey(ref) : '';
  const relay = ref?.relay;
  const id = ref?.id;
  const [state, setState] = useState<GroupChat & { key: string }>({ key: '', messages: [], loading: true });

  useEffect(() => {
    if (!relay || !id) return;
    const controller = new AbortController();
    const { signal } = controller;
    const seen = new Map<string, NostrEvent>();
    let ready = false;
    let logins = 0;
    let loggingIn = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (closed?: string, unreachable = false) => {
      clearTimeout(timer);
      timer = undefined;
      setState({ key, messages: withoutDeleted([...seen.values()]).sort((a, b) => a.created_at - b.created_at), loading: false, closed, unreachable });
    };
    // A relay that doesn't answer: said so, while it keeps trying in case it comes back.
    const slow = setTimeout(() => {
      if (!ready) show(undefined, true);
    }, 12_000);
    void (async () => {
      while (!signal.aborted) {
        try {
          const filters = [{ kinds: [GROUP_CHAT], '#h': [id], limit: 200 }, { kinds: [5, GROUP_DELETE_EVENT], '#h': [id], limit: 200 }];
          for await (const message of nostr.relay(relay).req(filters, { signal })) {
            if (message[0] === 'EVENT') {
              seen.set(message[2].id, message[2]);
              // Several at once arrive together: shown once they have.
              if (ready && !timer) timer = setTimeout(() => show(), 60);
            } else if (message[0] === 'EOSE') {
              ready = true;
              show();
            } else if (message[0] === 'CLOSED') {
              // The relay asks who is reading first: the app logs in to it, then asks again.
              if (message[2]?.startsWith('auth-required') && logins++ < 2) {
                loggingIn = true;
                break;
              }
              show(message[2] || t('The relay closed this chat.'));
              return;
            }
          }
        } catch {
          // Connection lost: subscribe again below.
        }
        if (!ready && !loggingIn && !signal.aborted) show(undefined, true);
        await new Promise((resolve) => setTimeout(resolve, loggingIn ? 1500 : 3000));
        loggingIn = false;
      }
    })();
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(slow);
    };
  }, [relay, id, key, nostr, member]);

  return state.key === key ? state : { messages: [], loading: true };
}

/** Sign an event as the account and send it to the group's relay only. */
function useGroupSender() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  return async (relay: string, kind: number, content: string, tags: string[][]) => {
    if (!user) throw new Error(t('You need to be logged in.'));
    const event = await user.signer.signEvent({ kind, content, tags, created_at: now() });
    await nostr.relay(relay).event(event, { signal: AbortSignal.timeout(12_000) });
    return event;
  };
}

/** Write in a group's chat. */
export function useSendGroupMessage(ref: GroupRef | undefined) {
  const send = useGroupSender();
  const { user } = useCurrentUser();
  return useMutation({
    mutationFn: ({ content, recent, replyTo }: { content: string; recent: NostrEvent[]; replyTo?: NostrEvent }) => {
      if (!ref) throw new Error(t('Group not found.'));
      // An answer quotes the message it is for, as other group apps do (NIP-C7).
      const quote = replyTo && nip19.neventEncode({ id: replyTo.id, author: replyTo.pubkey, kind: replyTo.kind, relays: [ref.relay] });
      return send(ref.relay, GROUP_CHAT, quote ? `nostr:${quote}\n${content}` : content, [
        ['h', ref.id],
        ...(replyTo ? [['q', replyTo.id, ref.relay, replyTo.pubkey]] : []),
        ...previousTag(recent, user?.pubkey),
      ]);
    },
  });
}

function refresh(queryClient: QueryClient, ref: GroupRef) {
  // The relay adds or removes the person a moment after the request.
  for (const delay of [800, 3000]) {
    setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['relay-groups', 'group', ref.relay, ref.id] }), delay);
  }
}

/** Ask to join (with an invite code, if there is one), or leave. Kept in the account's list too. */
export function useJoinRelayGroup(ref: GroupRef | undefined) {
  const send = useGroupSender();
  const keep = useKeepRelayGroup();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ join, code, name }: { join: boolean; code?: string; name?: string }) => {
      if (!ref) throw new Error(t('Group not found.'));
      try {
        await send(ref.relay, join ? GROUP_JOIN : GROUP_LEAVE, '', [['h', ref.id], ...(join && code ? [['code', code]] : [])]);
      } catch (error) {
        // Already in (or already out): as asked.
        if (!(error instanceof Error && error.message.startsWith('duplicate:'))) throw error;
      }
      refresh(queryClient, ref);
      await keep.mutateAsync({ group: { ...ref, name }, keep: join }).catch(() => undefined);
    },
  });
}

/** A new group on a relay that lets people make them: made, named, then kept in the list. */
export function useCreateRelayGroup() {
  const send = useGroupSender();
  const keep = useKeepRelayGroup();
  return useMutation({
    mutationFn: async ({ relay, name, about, picture, open }: { relay: string; name: string; about: string; picture?: string; open: boolean }) => {
      const ref: GroupRef = { id: newGroupId(), relay, name };
      await send(relay, GROUP_CREATE, '', [['h', ref.id]]);
      await send(relay, GROUP_EDIT, '', [
        ['h', ref.id],
        ['name', name],
        ...(about ? [['about', about]] : []),
        ...(picture ? [['picture', picture]] : []),
        ['public'],
        [open ? 'open' : 'closed'],
      ]);
      await keep.mutateAsync({ group: ref, keep: true }).catch(() => undefined);
      return ref;
    },
  });
}

export type GroupChange =
  | { type: 'message'; message: NostrEvent }
  | { type: 'person'; pubkey: string; add: boolean }
  | { type: 'edit'; group: RelayGroup; name: string; about: string; open: boolean }
  | { type: 'invite'; code: string }
  | { type: 'delete' };

/** What a group's admins do: the relay checks who asks and refuses anyone else. One's own message needs no admin. */
export function useManageRelayGroup(ref: GroupRef | undefined) {
  const send = useGroupSender();
  const { user } = useCurrentUser();
  const keep = useKeepRelayGroup();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: GroupChange) => {
      if (!ref) throw new Error(t('Group not found.'));
      const h = ['h', ref.id];
      switch (change.type) {
        case 'message': {
          const { id, pubkey, kind } = change.message;
          await (pubkey === user?.pubkey
            ? send(ref.relay, 5, '', [h, ['e', id], ['k', String(kind)]])
            : send(ref.relay, GROUP_DELETE_EVENT, '', [h, ['e', id]]));
          return;
        }
        case 'person':
          await send(ref.relay, change.add ? GROUP_PUT_USER : GROUP_REMOVE_USER, '', [h, ['p', change.pubkey]]);
          break;
        case 'edit':
          await send(ref.relay, GROUP_EDIT, '', groupEditTags(change.group, change));
          break;
        case 'invite':
          await send(ref.relay, GROUP_INVITE, '', [h, ['code', change.code]]);
          return;
        case 'delete':
          await send(ref.relay, GROUP_DELETE, '', [h]);
          await keep.mutateAsync({ group: ref, keep: false }).catch(() => undefined);
          void queryClient.invalidateQueries({ queryKey: ['relay-groups', 'directory', ref.relay] });
          return;
      }
      refresh(queryClient, ref);
    },
  });
}
