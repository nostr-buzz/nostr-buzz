import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

/** Relays that answer NIP-45 COUNT and hold many follow lists. */
const COUNT_RELAYS = ['wss://relay.ditto.pub/', 'wss://relay.dreamith.to/'];

/**
 * About how many people follow someone: each relay counts the follow lists it holds that name
 * them, and the largest answer is kept. No lists are downloaded. Undefined while asking, and when
 * no relay answers (the number is then simply left out).
 */
export function useFollowerCount(pubkey: string | undefined): number | undefined {
  const { nostr } = useNostr();
  const { data } = useQuery({
    queryKey: ['nostr', 'follower-count', pubkey],
    enabled: !!pubkey,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: async ({ signal }): Promise<number | null> => {
      if (!pubkey) return null;
      const answers = await Promise.allSettled(COUNT_RELAYS.map(async url => {
        const relay = nostr.relay(url);
        if (!relay.count) throw new Error('COUNT is not supported');
        return relay.count([{ kinds: [3], '#p': [pubkey] }], { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
      }));
      const counts = answers.flatMap(answer => answer.status === 'fulfilled' && Number.isSafeInteger(answer.value.count) ? [answer.value.count] : []);
      return counts.length ? Math.max(...counts) : null;
    },
  });
  return data ?? undefined;
}
