import type { NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useFollows } from '@/hooks/useFollows';
import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useSocialRelays } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { isAdultPack, latestByAddress, PACK_KINDS, type PeopleList, parsePeopleList, suggestablePack } from '@/lib/social/lists';
import { queryRelays } from '@/lib/social/queryRelays';

/** Authors per filter when asking for the packs of the people you follow. */
const AUTHORS_PER_FILTER = 250;
/** Packs one person can place among the suggestions, so no one fills the page. */
const PER_AUTHOR = 2;

const newestFirst = (a: PeopleList, b: PeopleList) => b.event.created_at - a.event.created_at || a.event.id.localeCompare(b.event.id);

/** A rough sense of a pack's care: a cover, a few words, a group that is neither tiny nor huge. */
function care(pack: PeopleList): number {
  return (pack.image ? 2 : 0) + (pack.description ? 1 : 0) + (pack.members.length >= 8 && pack.members.length <= 300 ? 2 : 0);
}

/** At most `PER_AUTHOR` per author, and one pack per title. */
function varied(packs: PeopleList[]): PeopleList[] {
  const perAuthor = new Map<string, number>();
  const titles = new Set<string>();
  return packs.filter((pack) => {
    const count = perAuthor.get(pack.event.pubkey) ?? 0;
    const title = pack.title.trim().toLowerCase();
    if (count >= PER_AUTHOR || titles.has(title)) return false;
    perAuthor.set(pack.event.pubkey, count + 1);
    titles.add(title);
    return true;
  });
}

/**
 * Follow packs to suggest: those made by people you follow, then others found on the relays,
 * the more carefully made first. Packs by blocked people and adult packs are left out. Your own
 * packs are not here: `usePeopleLists(pubkey, FOLLOW_PACK)` has them.
 */
export function useFollowPacks() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  const social = useSocialRelays(true);
  const discovery = useDiscoveryRelays();
  const relays = useMemo(() => uniqueRelays([...social, ...discovery]), [social, discovery]);
  const blocked = useBlockedSet();
  const followed = follows.data;
  const waiting = !!user && follows.isPending;

  const query = useQuery({
    queryKey: ['social', 'follow-packs', relays, user?.pubkey ?? '', follows.dataUpdatedAt],
    enabled: !waiting,
    staleTime: 10 * 60_000,
    queryFn: async ({ signal }) => {
      const filters: NostrFilter[] = [{ kinds: PACK_KINDS, limit: 150 }];
      const authors = followed ?? [];
      for (let i = 0; i < authors.length; i += AUTHORS_PER_FILTER) {
        filters.push({ kinds: PACK_KINDS, authors: authors.slice(i, i + AUTHORS_PER_FILTER), limit: 100 });
      }
      return latestByAddress(await queryRelays(nostr, relays, filters, signal));
    },
  });
  const kept = useUndeleted(query.data ?? [], relays);

  const groups = useMemo(() => {
    const following = new Set(followed);
    const packs = kept.flatMap((event) => parsePeopleList(event) ?? [])
      .filter((pack) => pack.event.pubkey !== user?.pubkey && !blocked.has(pack.event.pubkey));
    // Someone you follow may share a small group: two people are enough there.
    const network = packs
      .filter((pack) => following.has(pack.event.pubkey) && pack.members.length >= 2 && !isAdultPack(pack))
      .sort(newestFirst);
    const more = packs
      .filter((pack) => !following.has(pack.event.pubkey) && suggestablePack(pack))
      .sort((a, b) => care(b) - care(a) || newestFirst(a, b));
    return { network: varied(network).slice(0, 24), more: varied(more).slice(0, 36) };
  }, [kept, followed, user?.pubkey, blocked]);

  return { ...groups, isLoading: waiting || query.isPending, isError: query.isError, refetch: query.refetch };
}
