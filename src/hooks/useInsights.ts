import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { useBlockedSet } from '@/hooks/useBlockList';
import { useSocialRelays, useZapRelays } from '@/hooks/useSocial';
import { collect } from '@/hooks/useWrapped';
import { useZapIssuers } from '@/hooks/useZapIssuers';
import { computeInsights, type InsightPeriod, insightsWindow } from '@/lib/social/insights';
import { GENERIC_REPOST, NOTE, REACTION, REPOST, ZAP_RECEIPT } from '@/lib/social/notes';

/**
 * How the person's posts did in the last `days` (see `computeInsights`): their notes, what
 * named them on their relays, and zap receipts where Lightning wallets publish them.
 */
export function useInsights(pubkey: string | undefined, days: InsightPeriod) {
  const { nostr } = useNostr();
  const relays = useSocialRelays(true);
  const zapRelays = useZapRelays();
  const blocked = useBlockedSet();
  const { data: issuers } = useZapIssuers();

  return useQuery({
    queryKey: ['insights', pubkey ?? '', days, issuers ?? []],
    // Wait for the wallet's receipt signer, so zaps are checked once and not counted twice.
    enabled: !!pubkey && !!issuers,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      if (!pubkey || !issuers) throw new Error('No account');
      const now = new Date();
      const window = insightsWindow(days, now);
      const [notes, engagement, zaps] = await Promise.all([
        collect(nostr, relays, { kinds: [NOTE], authors: [pubkey], ...window }, signal, 1000),
        collect(nostr, relays, { kinds: [REACTION, REPOST, GENERIC_REPOST, NOTE], '#p': [pubkey], ...window }, signal, 3000),
        collect(nostr, zapRelays, { kinds: [ZAP_RECEIPT], '#p': [pubkey], ...window }, signal, 1000),
      ]);
      return computeInsights({ me: pubkey, days, now, notes, engagement, zaps, issuers, blocked });
    },
  });
}
