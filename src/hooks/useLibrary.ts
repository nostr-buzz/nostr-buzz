import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { acceptSocialEvent, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { GLOBAL_RELAYS, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { articleRelayHints } from '@/lib/social/articles';
import {
  addressOf, isAddressable, isReplaceable, type LibrarySection, parseLibraryItem, relaysForKind, REPO, STATUS_KINDS, tagOf, tagsOf, WIKI, wikiName,
} from '@/lib/social/library';
import type { Template } from '@/lib/social/libraryForms';
import { queryRelays } from '@/lib/social/queryRelays';

const ADULT = new Set(['nsfw', 'porn', 'xxx', 'adult', 'hentai', 'nude', 'sex']);
const PAGE = 200;
const NONE: string[] = [];

/** The newest version of each addressable or replaceable event; others as they are. */
export function newestVersions(events: readonly NostrEvent[]): NostrEvent[] {
  const newest = new Map<string, NostrEvent>();
  for (const event of events) {
    const key = addressOf(event) ?? event.id;
    const current = newest.get(key);
    if (!current || event.created_at > current.created_at || (event.created_at === current.created_at && event.id < current.id)) newest.set(key, event);
  }
  return [...newest.values()];
}

/** What a section holds, newest first, from people followed or everyone. */
export function useLibrary(section: LibrarySection, followsOnly: boolean, search: string) {
  const { nostr } = useNostr();
  const me = useCurrentUser().user?.pubkey;
  const following = followsOnly && !!me;
  const follows = useFollows(following ? me : undefined);
  const social = useSocialRelays();
  const relays = useMemo(() => uniqueRelays([...social, ...GLOBAL_RELAYS, ...section.relays]), [social, section.relays]);
  const authors = useMemo(() => following && follows.data && me ? [...new Set([...follows.data, me])] : undefined, [following, follows.data, me]);
  // A wiki page is asked for by its name, so every page can be found, not only recent ones.
  const name = section.kinds[0] === WIKI ? wikiName(search) : '';

  const query = useQuery({
    queryKey: ['library', section.id, following ? me : 'everyone', authors?.length ?? 0, relays, name],
    enabled: !following || !!authors,
    queryFn: async ({ signal }) => {
      const base: NostrFilter = { kinds: section.kinds, limit: section.limit ?? PAGE, ...section.only, ...(name ? { '#d': [name] } : {}) };
      const filters = authors
        ? Array.from({ length: Math.ceil(authors.length / 500) }, (_, index) => ({ ...base, authors: authors.slice(index * 500, (index + 1) * 500) }))
        : [base];
      const events = await queryRelays(nostr, relays, filters, signal, { grace: 1500, max: 8000 });
      return events.filter((event) => section.kinds.includes(event.kind) && verifyEvent(event));
    },
    staleTime: 60_000,
  });

  const newest = useMemo(() => newestVersions(query.data ?? []), [query.data]);
  const visible = useVisible(useUndeleted(newest, relays));
  const items = useMemo(() => {
    if (!query.data) return undefined;
    const words = name ? '' : search.trim().toLowerCase();
    const seen = new Set<string>();
    return [...visible].sort((a, b) => b.created_at - a.created_at).filter((event) => {
      if (section.keep && !section.keep(event)) return false;
      if (tagsOf(event, 't').some((topic) => ADULT.has(topic.toLowerCase())) || event.tags.some(([tag]) => tag === 'content-warning')) return false;
      const card = parseLibraryItem(event);
      if (!card) return false;
      if (words && ![card.title, card.summary, ...card.topics, ...card.facts.map((fact) => fact.value)].join(' ').toLowerCase().includes(words)) return false;
      const key = section.key?.(event);
      if (key && seen.has(key)) return false;
      if (key) seen.add(key);
      return true;
    });
  }, [query.data, visible, section, search, name]);
  return { ...query, items, relays };
}

/** Events that point at one item: its issues, versions, reviews, visits. */
export function useLibraryRelated(key: string, filters: NostrFilter[], extra: string[] = NONE) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const relays = useMemo(() => uniqueRelays([...articleRelayHints(extra), ...social, ...GLOBAL_RELAYS]), [extra, social]);
  const query = useQuery({
    queryKey: ['library', 'related', key, relays],
    enabled: filters.length > 0,
    queryFn: async ({ signal }) => (await queryRelays(nostr, relays, filters, signal)).filter((event) => verifyEvent(event)),
    staleTime: 60_000,
  });
  const newest = useMemo(() => newestVersions(query.data ?? []).sort((a, b) => b.created_at - a.created_at), [query.data]);
  return { ...query, events: useVisible(useUndeleted(newest, relays)) };
}

/** One item by its address: the newest version, from its author only. */
export function useLibraryItem({ kind, pubkey, identifier }: { kind: number; pubkey: string; identifier: string }, hints: string[] = NONE) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const relays = useMemo(() => uniqueRelays([...articleRelayHints(hints), ...relaysForKind(kind), ...social, ...GLOBAL_RELAYS]), [hints, kind, social]);
  return useQuery({
    queryKey: ['library', 'item', kind, pubkey, identifier, relays],
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const filter: NostrFilter = { kinds: [kind], authors: [pubkey], limit: 5, ...(isAddressable(kind) ? { '#d': [identifier] } : {}) };
      const events = (await queryRelays(nostr, relays, [filter], signal, { grace: 1200, max: 8000 }))
        .filter((event) => event.kind === kind && event.pubkey === pubkey && (!isAddressable(kind) || (tagOf(event, 'd') ?? '') === identifier) && verifyEvent(event));
      return newestVersions(events)[0] ?? null;
    },
  });
}

/** Publishes a Library event, also to the relays its subject asks for. */
export function usePublishLibrary() {
  const { user } = useCurrentUser();
  const { nostr } = useNostr();
  const { mutateAsync } = useNostrPublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ template, base, relays = [] }: { template: Template; base?: NostrEvent; relays?: string[] }) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (base && base.pubkey !== user.pubkey) throw new Error(t('Only its author can change it.'));
      const replaces = isAddressable(template.kind) || isReplaceable(template.kind);
      // An edit within the same second as the version before it would lose to it.
      const created_at = Math.max(Math.floor(Date.now() / 1000), replaces && base ? base.created_at + 1 : 0);
      const event = await mutateAsync({ ...template, created_at });
      await Promise.allSettled(articleRelayHints(relays).slice(0, 5).map((relay) => nostr.relay(relay).event(event, { signal: AbortSignal.timeout(5000) })));
      if (verifyEvent(event)) acceptSocialEvent(nostr, event);
      void client.invalidateQueries({ queryKey: ['library'] });
      return event;
    },
  });
}

/** The state of an issue, patch or pull request: the newest word of its author or a maintainer (NIP-34). */
export function currentStatus(target: NostrEvent, events: readonly NostrEvent[], repo: NostrEvent | undefined): number {
  const owner = repo?.pubkey ?? tagsOf(target, 'a').find((value) => value.startsWith(`${REPO}:`))?.split(':')[1];
  const trusted = new Set([target.pubkey, owner, ...(repo?.tags.filter(([name]) => name === 'maintainers').flatMap(([, ...keys]) => keys) ?? [])]);
  const newest = events.filter((event) => STATUS_KINDS.includes(event.kind) && trusted.has(event.pubkey)
    && event.tags.some(([name, id, , marker]) => name === 'e' && id === target.id && marker !== 'mention'))
    .sort((a, b) => b.created_at - a.created_at)[0];
  return newest?.kind ?? STATUS_KINDS[0];
}
