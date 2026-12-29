import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { matchFilters } from 'nostr-tools/filter';
import { useMemo } from 'react';

import { useFollows } from '@/hooks/useFollows';
import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { SEARCH_RELAYS } from '@/hooks/useProfileSearch';
import { feedWindow, GLOBAL_RELAYS, mergeFeedPages, useEarlyPosts, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { type FeedVariable, FOLLOWS_VARIABLE, isPopular, KNOWN_VARIABLES, ME, resolveFeedFilter, variablesIn } from '@/lib/social/feedFilter';
import { isReply } from '@/lib/social/notes';
import { queryRelays } from '@/lib/social/queryRelays';

const PAGE = 40;
/** Relays cap how many people one filter may name. */
const AUTHORS = 500;
/** The relay whose search also orders posts and picks ones with media. */
const SORTING_RELAY = ['wss://relay.ditto.pub/'];
const HEX64 = /^[0-9a-f]{64}$/;
const NONE: readonly FeedVariable[] = [];

/** The event a variable points at: `e:<id>` or `a:<kind>:<pubkey>:<d>`. */
function pointerFilter(pointer: string, owner: string): NostrFilter | undefined {
  const [type, first = '', author = '', ...rest] = pointer.split(':');
  if (type === 'e') return HEX64.test(first) ? { ids: [first], limit: 1 } : undefined;
  const pubkey = author === ME ? owner : author;
  if (type !== 'a' || !/^\d{1,5}$/.test(first) || !HEX64.test(pubkey)) return undefined;
  const kind = Number(first);
  return { kinds: [kind], authors: [pubkey], ...(kind >= 30000 && kind < 40000 ? { '#d': [rest.join(':')] } : {}), limit: 1 };
}

/** What each name in the filter stands for, or undefined while that is being read. */
function useVariables(filter: NostrFilter | undefined, variables: readonly FeedVariable[], owner: string | undefined) {
  const { nostr } = useNostr();
  const relays = useSocialRelays(true);
  const used = filter ? variablesIn(filter) : [];
  const asked = used.flatMap((name) => variables.find((variable) => variable.name === name) ?? KNOWN_VARIABLES.find((variable) => variable.name === name) ?? []);
  // The usual one is the follow list, which the app keeps already.
  const usual = asked.some((variable) => variable.pointer === FOLLOWS_VARIABLE.pointer && variable.tag === 'p');
  const others = asked.filter((variable) => !(variable.pointer === FOLLOWS_VARIABLE.pointer && variable.tag === 'p'));
  const follows = useFollows(usual ? owner : undefined);
  const query = useQuery({
    queryKey: ['social', 'feed-variables', owner, others],
    enabled: !!owner && others.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }): Promise<Record<string, string[]>> => Object.fromEntries(await Promise.all(others.map(async ({ name, tag, pointer }) => {
      const target = pointerFilter(pointer, owner!);
      if (!target) return [name, []] as const;
      const found = (await queryRelays(nostr, relays, [target], signal)).filter((event) => matchFilters([target], event)).sort((a, b) => b.created_at - a.created_at)[0];
      return [name, (found?.tags ?? []).filter(([key, value]) => key === tag && value).map(([, value]) => value)] as const;
    }))),
  });
  // A visitor has nobody to follow: nothing to wait for.
  const ready = !owner || (!usual || follows.isFetched || follows.data !== undefined) && (!others.length || query.isFetched);
  return useMemo(() => {
    if (!ready) return undefined;
    const values = new Map<string, readonly string[]>(Object.entries(query.data ?? {}));
    for (const variable of asked) if (!others.includes(variable)) values.set(variable.name, follows.data ?? []);
    return values;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `asked` and `others` are named by the filter and variables
  }, [ready, query.data, follows.data, filter, variables]);
}

/** Posts that match a filter someone put together. `owner` is who `$me` stands for, `only` the relays to ask in place of the usual ones. */
export function useFilterFeed(filter: NostrFilter | undefined, owner: string | undefined, variables: readonly FeedVariable[] = NONE, enabled = true, only?: string[]) {
  const { nostr } = useNostr();
  const social = useSocialRelays(true);
  const values = useVariables(enabled ? filter : undefined, variables, owner);
  const resolved = useMemo(() => filter && values ? resolveFeedFilter(filter, owner, values) : undefined, [filter, owner, values]);
  const popular = !!resolved && isPopular(resolved);
  const everyone = !!resolved && !resolved.authors && !resolved.ids;
  const relays = useMemo(() => {
    if (!resolved) return [];
    if (only) return only;
    if (resolved.search) return /(?:^|\s)[a-z]+:\w/.test(resolved.search) ? SORTING_RELAY : SEARCH_RELAYS;
    // From everyone, with nothing else to go by, only relays that keep spam out are worth asking.
    if (everyone && !resolved['#t']) return GLOBAL_RELAYS;
    return uniqueRelays([...social, ...GLOBAL_RELAYS]);
  }, [resolved, social, everyone, only]);
  const key = JSON.stringify(resolved);
  const { early, onEvents } = useEarlyPosts(key);
  const query = useInfiniteQuery({
    queryKey: ['social', 'filter-feed', key, relays],
    enabled: enabled && !!resolved,
    staleTime: 60_000,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }): Promise<NostrEvent[]> => {
      if (!resolved) return [];
      const limit = popular ? 100 : everyone ? PAGE * 2 : PAGE;
      const { authors } = resolved;
      const end = until ?? resolved.until;
      const page: NostrFilter = { ...resolved, limit, ...(end !== undefined ? { until: end } : {}) };
      const filters = authors ? Array.from({ length: Math.ceil(authors.length / AUTHORS) }, (_, index) => ({ ...page, authors: authors.slice(index * AUTHORS, (index + 1) * AUTHORS) })) : [page];
      const found = (await queryRelays(nostr, relays, filters, signal, { onEvents: until || popular ? undefined : onEvents })).filter((event) => matchFilters(filters, event));
      // The relay's own order is the answer; sorting would lose it.
      return popular ? found : feedWindow([...found].sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id)), limit);
    },
    getNextPageParam: (last) => popular || !last.length ? undefined : last[last.length - 1].created_at - 1,
  });
  const merged = useMemo(() => {
    const pages = query.data?.pages ?? (resolved ? [early.filter((event) => matchFilters([resolved], event))] : []);
    return popular ? pages.flat().filter((event) => !everyone || !isReply(event)) : mergeFeedPages(pages, everyone);
  }, [query.data, early, resolved, popular, everyone]);
  const events = useVisible(useUndeleted(merged, relays));
  const waiting = enabled && !!filter && !values;
  return { ...query, isLoading: (waiting || query.isLoading) && !events.length, events };
}
