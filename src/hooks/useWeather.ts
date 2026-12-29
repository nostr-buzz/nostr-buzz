import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { GLOBAL_RELAYS, useSocialRelays } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { queryRelays } from '@/lib/social/queryRelays';
import { stationAddress, summarize, WEATHER_READING } from '@/lib/social/weather';

const DAY = 86_400;

/** What a station's sensors read lately. Only the station's own key counts. */
export function useReadings(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const relays = uniqueRelays([...useSocialRelays(), ...GLOBAL_RELAYS, 'wss://relay.ditto.pub/', 'wss://relay.primal.net/']);
  return useQuery({
    queryKey: ['weather', pubkey, relays],
    enabled: !!pubkey,
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const found = await queryRelays(nostr, relays, [{ kinds: [WEATHER_READING], authors: [pubkey!], limit: 200 }], signal, { grace: 1000, max: 8000 });
      const own = found.filter((event) => event.pubkey === pubkey && event.kind === WEATHER_READING && (!event.tags.some(([name]) => name === 'a') || event.tags.some(([name, value]) => name === 'a' && value === stationAddress(pubkey!))));
      const newest = Math.max(0, ...own.map((event) => event.created_at));
      return summarize(own.filter((event) => event.created_at > newest - DAY));
    },
  });
}
