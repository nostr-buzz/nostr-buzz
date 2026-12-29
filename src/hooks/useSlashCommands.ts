import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { dmRelayInfoQueryOptions, useDiscoveryRelays } from '@/hooks/useDMRelays';
import { newestVersions } from '@/hooks/useLibrary';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { GLOBAL_RELAYS, useSocialRelays } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { addressOf, COMMAND, isCommand, parseAddress, tagOf, tagsOf } from '@/lib/social/library';
import { queryRelays } from '@/lib/social/queryRelays';

/** The commands someone wants at hand (NIP-CD, a NIP-51 list). */
const COMMAND_LIST = 10992;
const NONE: NostrEvent[] = [];

const addresses = (list: NostrEvent | null | undefined) => list ? tagsOf(list, 'a').filter((value) => parseAddress(value)?.kind === COMMAND) : [];

function useCommandList() {
  const { nostr } = useNostr();
  const me = useCurrentUser().user?.pubkey;
  const relays = useSocialRelays(true);
  return useQuery({
    queryKey: ['slash-commands', 'list', me, relays],
    enabled: !!me,
    staleTime: 10 * 60_000,
    queryFn: async ({ signal }) => {
      const lists = await queryRelays(nostr, relays, [{ kinds: [COMMAND_LIST], authors: [me!], limit: 1 }], signal);
      return newestVersions(lists.filter((event) => event.kind === COMMAND_LIST && event.pubkey === me && verifyEvent(event)))[0] ?? null;
    },
  });
}

/** Whether a command is on the account's list, and a way to put it there or take it off. */
export function useCommandInstall(command: NostrEvent) {
  const list = useCommandList();
  const client = useQueryClient();
  const { mutateAsync: publish } = useNostrPublish();
  const address = addressOf(command)!;
  const installed = addresses(list.data).includes(address);
  const change = useMutation({
    mutationFn: async () => {
      // From the newest list, so a command added on another device stays.
      const { data: current, isError } = await list.refetch();
      if (isError || current === undefined) throw new Error(t("Couldn't load. Try again."));
      const rest = (current?.tags ?? []).filter(([name, value]) => name !== 'a' || value !== address);
      await publish({
        kind: COMMAND_LIST, content: current?.content ?? '', tags: installed ? rest : [...rest, ['a', address]],
        created_at: Math.max(Math.floor(Date.now() / 1000), (current?.created_at ?? 0) + 1),
      });
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['slash-commands'] }),
  });
  return { installed, ready: list.isSuccess, change };
}

/** Whether a command listens to a post of this kind by this person. */
function inScope(command: NostrEvent, kind: number, me: string): boolean {
  const scopes = tagsOf(command, 's');
  const any = (type: string, value: string) => {
    const wanted = scopes.filter((scope) => scope.startsWith(`${type}:`));
    return !wanted.length || wanted.includes(`${type}:${value}`);
  };
  // One that waits for a certain tag or relay belongs to a group, not to a public post.
  return any('kind', String(kind)) && any('author', me) && !scopes.some((scope) => /^(?:tag|relay):/.test(scope));
}

/** The installed commands that fit what is being typed at the start of a post, and a way to let their apps know. */
export function useSlashCommands(text: string, kind: number) {
  const { nostr } = useNostr();
  const me = useCurrentUser().user?.pubkey;
  const client = useQueryClient();
  const discovery = useDiscoveryRelays();
  const social = useSocialRelays();
  const list = useCommandList();
  const wanted = useMemo(() => addresses(list.data).slice(0, 100), [list.data]);
  const definitions = useQuery({
    queryKey: ['slash-commands', 'definitions', wanted],
    enabled: wanted.length > 0,
    staleTime: 10 * 60_000,
    queryFn: async ({ signal }) => {
      const filters = wanted.map((value) => parseAddress(value)!).map(({ pubkey, identifier }) => ({ kinds: [COMMAND], authors: [pubkey], '#d': [identifier], limit: 1 }));
      const events = await queryRelays(nostr, uniqueRelays([...social, ...GLOBAL_RELAYS]), filters, signal);
      return newestVersions(events.filter((event) => wanted.includes(addressOf(event) ?? '') && isCommand(event) && verifyEvent(event)));
    },
  });
  const usable = useMemo(() => me ? (definitions.data ?? NONE).filter((command) => inScope(command, kind, me)) : NONE, [definitions.data, kind, me]);
  const typed = /^\/([^\s@]*)$/.exec(text)?.[1]?.toLowerCase();
  const matches = typed === undefined ? NONE : usable.filter((command) => tagOf(command, 'command')!.toLowerCase().startsWith(typed)).slice(0, 8);

  /** Sends a post that calls a command to where the command's app reads. */
  const deliver = async (event: NostrEvent) => {
    const name = /^\/([^\s@]+)/.exec(event.content)?.[1];
    const apps = new Set(usable.filter((command) => tagOf(command, 'command') === name).map((command) => command.pubkey));
    await Promise.all([...apps].map(async (pubkey) => {
      const { nip65Read } = await client.fetchQuery(dmRelayInfoQueryOptions(nostr, pubkey, discovery));
      if (nip65Read.length) await nostr.event(event, { relays: nip65Read.slice(0, 6), signal: AbortSignal.timeout(6000) });
    })).catch(() => undefined);
  };
  return { matches, deliver };
}
