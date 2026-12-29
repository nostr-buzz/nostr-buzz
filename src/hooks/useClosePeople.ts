import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useChangeOwnList, useOwnList } from '@/hooks/useLists';
import { GLOBAL_RELAYS, useSocialRelays } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { type CloseKind, closePeople, closePeopleTags } from '@/lib/social/closePeople';
import { latestByAddress } from '@/lib/social/lists';
import { queryRelays } from '@/lib/social/queryRelays';

/** Someone's newest event of a replaceable kind, from them only. */
export function useTheirList(kind: number, pubkey: string | undefined, enabled = true) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = uniqueRelays([...useSocialRelays(), ...GLOBAL_RELAYS]);
  const mine = !!user && user.pubkey === pubkey;
  // One's own comes from the cache that changes are written to, so they show at once.
  const own = useOwnList(kind);
  const theirs = useQuery({
    queryKey: ['social', 'their-list', kind, pubkey, relays],
    enabled: enabled && !!pubkey && !mine,
    staleTime: 10 * 60_000,
    queryFn: async ({ signal }): Promise<NostrEvent | null> =>
      latestByAddress((await queryRelays(nostr, relays, [{ kinds: [kind], authors: [pubkey!], limit: 3 }], signal)).filter((event) => event.kind === kind && event.pubkey === pubkey))[0] ?? null,
  });
  return mine ? own : theirs;
}

/** Someone's Top 8 or love list, and changing one's own. */
export function useClosePeople(kind: CloseKind, pubkey: string | undefined) {
  const query = useTheirList(kind, pubkey);
  const change = useChangeOwnList(kind);
  const people = useMemo(() => closePeople(query.data), [query.data]);
  const save = (next: (people: string[]) => string[]) => change.mutateAsync((tags) => {
    const now = closePeople({ kind, tags } as NostrEvent);
    return closePeopleTags(kind, tags, next(now));
  });
  return { people, isLoading: query.isLoading, save, saving: change.isPending };
}
