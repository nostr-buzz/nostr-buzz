import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useBlockedSet } from '@/hooks/useBlockList';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useFollowers } from '@/hooks/useFollowers';
import { useFollows } from '@/hooks/useFollows';
import { queryRelays } from '@/lib/social/queryRelays';

const HEX = /^[0-9a-f]{64}$/;
const DIRECT_LIMIT = 160;
const BRIDGE_LIMIT = 24;
const CONNECTIONS_PER_LIST = 48;
const SUGGESTION_LIMIT = 96;

export interface NetworkPerson {
  pubkey: string;
  following: boolean;
  follower: boolean;
  via: string[];
}

// Spread a bounded sample through the list even if a contact follows thousands of people.
function sample<T>(items: T[], limit: number): T[] {
  if (items.length <= limit) return items;
  return Array.from({ length: limit }, (_, i) => items[Math.floor(i * items.length / limit)]);
}

function alternate<T>(first: T[], second: T[]): T[] {
  const merged = new Set<T>();
  for (let i = 0; i < Math.max(first.length, second.length); i++) {
    if (i < first.length) merged.add(first[i]);
    if (i < second.length) merged.add(second[i]);
  }
  return [...merged];
}

function latestLists(events: NostrEvent[]) {
  const latest = new Map<string, NostrEvent>();
  for (const event of events) {
    if (event.kind !== 3) continue;
    const old = latest.get(event.pubkey);
    if (!old || event.created_at > old.created_at || (event.created_at === old.created_at && event.id < old.id)) {
      latest.set(event.pubkey, event);
    }
  }
  return latest;
}

export function useExploreNetwork(owner: string) {
  const { nostr } = useNostr();
  const relays = useDiscoveryRelays();
  const blocked = useBlockedSet();
  const following = useFollows(owner);
  const followers = useFollowers(owner);
  const direct = useMemo(() => {
    const keep = (key: string) => HEX.test(key) && key !== owner && !blocked.has(key);
    const outgoing = new Set(following.data?.filter(keep));
    const incoming = new Set(followers.data?.pages.flatMap(page => page.pubkeys).filter(keep));
    const keys = alternate(sample([...outgoing], DIRECT_LIMIT), sample([...incoming], DIRECT_LIMIT));
    return { keys, outgoing, incoming };
  }, [owner, blocked, following.data, followers.data]);
  const bridges = direct.keys.slice(0, BRIDGE_LIMIT);
  const expansion = useQuery({
    queryKey: ['social', 'explore-connections', owner, relays, bridges],
    enabled: bridges.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const seeds = new Set(bridges);
      const filters: NostrFilter[] = [{ kinds: [3], authors: bridges, limit: bridges.length }];
      // A popular contact shouldn't consume the entire incoming-edge budget.
      for (let i = 0; i < bridges.length; i += 4) {
        filters.push({ kinds: [3], '#p': bridges.slice(i, i + 4), limit: 32 });
      }
      const found = latestLists(await queryRelays(nostr, relays, filters, signal));
      const candidates = [...found.values()].filter(e => !seeds.has(e.pubkey) && e.tags.some(([t, k]) => t === 'p' && seeds.has(k)))
        .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id)).slice(0, 128);
      // A newer list can remove a follow and therefore disappear from the p-tag query.
      const authors = candidates.map(e => e.pubkey);
      const checked = authors.length ? await queryRelays(nostr, relays, [{ kinds: [3], authors, limit: authors.length }], signal) : [];
      signal.throwIfAborted();
      const lists = latestLists([...bridges.flatMap(key => found.get(key) ?? []), ...candidates, ...checked]);
      const edges = new Map<string, Set<string>>();
      function connect(key: string, bridge: string) {
        if (key === owner || key === bridge || !HEX.test(key)) return;
        const via = edges.get(key) ?? new Set<string>();
        via.add(bridge);
        edges.set(key, via);
      }
      for (const bridge of bridges) {
        const tags = lists.get(bridge)?.tags ?? [];
        const outgoing = new Set(tags.filter(([t, k]) => t === 'p' && HEX.test(k)).map(([, k]) => k));
        for (const key of sample([...outgoing], CONNECTIONS_PER_LIST)) connect(key, bridge);
      }
      for (const key of authors) {
        for (const [t, k] of lists.get(key)?.tags ?? []) if (t === 'p' && seeds.has(k)) connect(key, k);
      }
      return [...edges].map(([pubkey, via]) => ({ pubkey, via: [...via] }));
    },
  });

  const people = useMemo(() => {
    const connections = new Map(expansion.data?.map(person => [person.pubkey, person.via]));
    const person = (pubkey: string): NetworkPerson => ({
      pubkey, following: direct.outgoing.has(pubkey), follower: direct.incoming.has(pubkey), via: connections.get(pubkey) ?? [],
    });
    const wider = [...connections.keys()]
      .filter(key => !blocked.has(key) && !direct.outgoing.has(key) && !direct.incoming.has(key))
      .map(person).sort((a, b) => b.via.length - a.via.length || a.pubkey.localeCompare(b.pubkey)).slice(0, SUGGESTION_LIMIT);
    const close = direct.keys.map(person);
    const newFollowers = close.filter(p => p.follower && !p.following);
    const familiar = close.filter(p => p.following);
    return {
      // Reserve space for familiar people alongside accounts the user might want to follow.
      suggestions: alternate(alternate(wider, newFollowers), familiar).slice(0, 24),
      directAuthors: direct.keys,
      widerAuthors: wider.map(p => p.pubkey),
    };
  }, [direct, expansion.data, blocked]);
  return { ...people, loading: following.isLoading || followers.isLoading || expansion.isLoading };
}
