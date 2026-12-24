import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useFollows } from '@/hooks/useFollows';
import { queryRelays } from '@/lib/social/queryRelays';

export interface SuggestedFollow {
  pubkey: string;
  /** People the account follows who follow this person. */
  via: string[];
}

const HEX64 = /^[0-9a-f]{64}$/;
/** How many of the account's follows are asked for their own lists. */
const SAMPLE = 40;

/** A spread of the list that stays the same for a day, so suggestions don't jump around. */
function sample(follows: string[], day: number): string[] {
  if (follows.length <= SAMPLE) return follows;
  const step = follows.length / SAMPLE;
  const start = day % follows.length;
  return Array.from({ length: SAMPLE }, (_, i) => follows[(start + Math.floor(i * step)) % follows.length]);
}

/**
 * People worth following: those whom several of the account's own follows follow.
 * Nothing is ranked by a server; it is counted here from public follow lists.
 */
export function useSuggestedFollows() {
  const { nostr } = useNostr();
  const me = useCurrentUser().user?.pubkey;
  const follows = useFollows(me).data;
  const relays = useDiscoveryRelays();
  const blocked = useBlockedSet();
  const [day] = useState(() => Math.floor(Date.now() / 86_400_000));
  const query = useQuery({
    // The follow list is not part of the key: following someone must not empty the box and load
    // it again. Whoever is followed since drops out below.
    queryKey: ['social', 'suggested-follows', me, day],
    enabled: !!me && !!follows && follows.length >= 3,
    staleTime: 60 * 60_000,
    gcTime: 6 * 60 * 60_000,
    queryFn: async ({ signal }): Promise<SuggestedFollow[]> => {
      if (!me || !follows) return [];
      const asked = sample(follows, day);
      const lists = await queryRelays(nostr, relays, [{ kinds: [3], authors: asked, limit: asked.length }], signal);
      // Each person's newest list only.
      const newest = new Map<string, (typeof lists)[number]>();
      for (const list of lists) {
        if (list.kind !== 3 || !asked.includes(list.pubkey)) continue;
        const known = newest.get(list.pubkey);
        if (!known || list.created_at > known.created_at) newest.set(list.pubkey, list);
      }
      const mine = new Set(follows);
      const via = new Map<string, string[]>();
      for (const list of newest.values()) {
        const seen = new Set<string>();
        for (const [name, value] of list.tags) {
          if (name !== 'p' || !value || !HEX64.test(value) || value === me || mine.has(value) || seen.has(value)) continue;
          seen.add(value);
          const friends = via.get(value);
          if (friends) friends.push(list.pubkey);
          else via.set(value, [list.pubkey]);
        }
      }
      return [...via]
        // One mutual says little: it takes two to be a suggestion.
        .filter(([, friends]) => friends.length >= 2)
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
        .slice(0, 30)
        .map(([pubkey, friends]) => ({ pubkey, via: friends }));
    },
  });
  // The follows as they were when the list was first shown. Someone followed from the list stays
  // in it, with the button turned to "Following": a row that jumps away looks like a mistake.
  const [before, setBefore] = useState<{ me?: string; follows: readonly string[] }>();
  if (follows && before?.me !== me) setBefore({ me, follows });
  const mine = useMemo(() => new Set(before?.follows ?? []), [before]);
  // Someone blocked since the list was made drops out at once.
  const people = useMemo(
    () => (query.data ?? []).filter(person => !mine.has(person.pubkey) && !blocked.has(person.pubkey)),
    [query.data, mine, blocked],
  );
  return { ...query, people };
}
