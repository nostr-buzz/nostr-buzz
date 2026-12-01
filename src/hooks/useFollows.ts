import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { queryRelays } from '@/lib/social/queryRelays';

const HEX64 = /^[0-9a-f]{64}$/;

/** Pubkeys the given user follows (kind 3), newest list wins. */
export function useFollows(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const relays = useDiscoveryRelays();

  return useQuery({
    queryKey: ['nostr', 'follows', pubkey ?? ''],
    enabled: !!pubkey,
    queryFn: async ({ signal }) => {
      if (!pubkey) return [];
      const events = await queryRelays(nostr, relays, [{ kinds: [3], authors: [pubkey], limit: 1 }], signal, { max: 5000 });
      const latest = events.filter(e => e.kind === 3 && e.pubkey === pubkey)
        .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))[0];
      if (!latest) return [];
      const seen = new Set<string>();
      for (const [name, value] of latest.tags) {
        if (name === 'p' && value && HEX64.test(value)) seen.add(value);
      }
      return [...seen];
    },
    staleTime: 5 * 60 * 1000,
  });
}
