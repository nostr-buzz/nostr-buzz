import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useSocialRelays } from '@/hooks/useSocial';
import { queryRelays } from '@/lib/social/queryRelays';
import { parseReport, REPORT_KIND } from '@/lib/social/reports';

/** One set per follow list, however many posts ask about it. */
const sets = new WeakMap<readonly string[], ReadonlySet<string>>();
const setOf = (list: readonly string[]): ReadonlySet<string> => {
  const known = sets.get(list) ?? new Set(list);
  sets.set(list, known);
  return known;
};

/** Photos and videos by this person wait for a tap: the setting is on and the reader doesn't follow them. */
export function useCoversMedia(): (pubkey: string) => boolean {
  const { user } = useCurrentUser();
  const { settings } = useChatSettings();
  const follows = useFollows(user?.pubkey).data;
  if (!user || !settings.coverStrangerMedia) return () => false;
  // Until the list is read, everyone counts as a stranger: showing too early can't be taken back.
  const known = follows && setOf(follows);
  return (pubkey) => pubkey !== user.pubkey && !known?.has(pubkey);
}

export const myReportsKey = (pubkey: string | undefined) => ['social', 'reported-posts', pubkey] as const;
const NONE: ReadonlySet<string> = new Set();
const idsOf = (ids: string[]): ReadonlySet<string> => new Set(ids);

/** Posts the reader reported, and didn't take back: feeds leave them out on all their devices. */
export function useReportedPosts(): ReadonlySet<string> {
  const { nostr } = useNostr();
  const me = useCurrentUser().user?.pubkey;
  const relays = useSocialRelays(true);
  const { data } = useQuery({
    queryKey: myReportsKey(me),
    enabled: !!me,
    staleTime: 10 * 60_000,
    select: idsOf,
    queryFn: async ({ signal }): Promise<string[]> => {
      if (!me) return [];
      const own = (await queryRelays(nostr, relays, [
        { kinds: [REPORT_KIND], authors: [me], limit: 500 }, { kinds: [5], authors: [me], '#k': [String(REPORT_KIND)], limit: 200 },
      ], signal)).filter((event: NostrEvent) => event.pubkey === me);
      const withdrawn = new Set(own.filter(({ kind }) => kind === 5).flatMap(({ tags }) => tags.filter(([name]) => name === 'e').map(([, id]) => id)));
      return [...new Set(own.flatMap((event) => (!withdrawn.has(event.id) && parseReport(event)?.eventId) || []))].sort();
    },
  });
  return data ?? NONE;
}
