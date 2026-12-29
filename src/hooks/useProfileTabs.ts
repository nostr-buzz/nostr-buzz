import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { GLOBAL_RELAYS, useSocialRelays } from '@/hooks/useSocial';
import { nowSeconds } from '@/lib/dm/nip17';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { PROFILE_TABS, type ProfileTab, profileTabTags, readProfileTabs } from '@/lib/social/feedFilter';
import { queryRelays } from '@/lib/social/queryRelays';

const tabsKey = (pubkey: string) => ['profile-tabs', pubkey] as const;
const newest = (events: (NostrEvent | null | undefined)[]): NostrEvent | null =>
  events.flatMap((event) => event ?? []).sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))[0] ?? null;

/** The tabs someone added to their profile, and changing one's own. */
export function useProfileTabs(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const client = useQueryClient();
  const { mutateAsync: publish } = useNostrPublish();
  const relays = uniqueRelays([...useSocialRelays(true), ...GLOBAL_RELAYS]);

  /** Only their own event counts: anyone can sign one, but not for them. */
  const read = async (author: string, signal: AbortSignal) => {
    let answered = 0;
    const found = await queryRelays(nostr, relays, [{ kinds: [PROFILE_TABS], authors: [author], limit: 1 }], signal, { grace: 600, onAnswer: () => { answered++; } });
    return { answered, event: newest(found.filter((event) => event.kind === PROFILE_TABS && event.pubkey === author)) };
  };
  const query = useQuery({
    queryKey: tabsKey(pubkey ?? ''),
    enabled: !!pubkey,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => newest([(await read(pubkey!, signal)).event, client.getQueryData<NostrEvent | null>(tabsKey(pubkey!))]),
  });
  const { tabs, variables } = useMemo(() => readProfileTabs(query.data?.tags ?? []), [query.data]);

  const save = useMutation({
    scope: { id: 'profile-tabs' },
    mutationFn: async (change: (tabs: ProfileTab[]) => ProfileTab[]) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      // Read again first, so tabs added in another app are kept.
      const { answered, event } = await read(user.pubkey, AbortSignal.timeout(8000));
      if (!answered) throw new Error(t('Relays did not answer. Try again.'));
      const base = newest([event, client.getQueryData<NostrEvent | null>(tabsKey(user.pubkey))]);
      const now = readProfileTabs(base?.tags ?? []);
      return publish({
        kind: PROFILE_TABS, content: '', created_at: Math.max(nowSeconds(), (base?.created_at ?? 0) + 1),
        tags: profileTabTags(change(now.tabs), now.variables),
      });
    },
    onSuccess: (event) => client.setQueryData(tabsKey(event.pubkey), event),
  });
  return { tabs, variables, save, isLoading: query.isLoading };
}
