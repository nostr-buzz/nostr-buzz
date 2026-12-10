import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useSocialRelays } from '@/hooks/useSocial';
import { queryRelays } from '@/lib/social/queryRelays';
import {
  DEFAULT_TRUST_PROVIDER,
  parseProviderList,
  TRUST_ASSERTION_KIND,
  TRUST_PROVIDERS_KIND,
  TrustBatcher,
  type TrustProvider,
  type TrustScore,
} from '@/lib/social/trustScore';

type Pool = ReturnType<typeof useNostr>['nostr'];

const batchers = new WeakMap<Pool, Map<string, TrustBatcher>>();

function batcherFor(nostr: Pool, provider: TrustProvider): TrustBatcher {
  let byProvider = batchers.get(nostr);
  if (!byProvider) batchers.set(nostr, byProvider = new Map());
  const key = `${provider.pubkey}|${provider.relay}`;
  let batcher = byProvider.get(key);
  if (!batcher) {
    batcher = new TrustBatcher(provider.pubkey, (pubkeys) => queryRelays(
      nostr,
      [provider.relay],
      [{ kinds: [TRUST_ASSERTION_KIND], authors: [provider.pubkey], '#d': pubkeys, limit: pubkeys.length }],
      AbortSignal.timeout(8000),
      { grace: 800, max: 6000 },
    ));
    byProvider.set(key, batcher);
  }
  return batcher;
}

/** The user's own NIP-85 provider for user ranks (kind 10040), or Brainstorm when they name none. */
export function useTrustProvider(): { provider: TrustProvider; ready: boolean } {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays(true);
  const owner = user?.pubkey;
  const query = useQuery({
    queryKey: ['trust-provider', owner ?? ''],
    enabled: Boolean(owner),
    staleTime: 30 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    retry: 1,
    queryFn: async ({ signal }) => {
      if (!owner) return null;
      const events = await queryRelays(nostr, relays, [{ kinds: [TRUST_PROVIDERS_KIND], authors: [owner], limit: 1 }], signal, { grace: 800, max: 5000 });
      const newest = events.filter((event) => event.pubkey === owner).sort((a, b) => b.created_at - a.created_at)[0];
      return parseProviderList(newest) ?? null;
    },
  });
  return {
    provider: query.data ?? DEFAULT_TRUST_PROVIDER,
    // Wait for the user's own choice so another provider's number never flashes first.
    ready: !owner || query.isFetched,
  };
}

/** A user's rank from the provider, or undefined when it's off, loading or the provider has none. */
export function useTrustScore(pubkey: string | undefined): { score: TrustScore | undefined; provider: TrustProvider } {
  const { nostr } = useNostr();
  const { settings } = useChatSettings();
  const { provider, ready } = useTrustProvider();
  const query = useQuery({
    queryKey: ['trust', provider.pubkey, provider.relay, pubkey ?? ''],
    enabled: settings.trustScores && Boolean(pubkey) && ready,
    staleTime: 6 * 60 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    retry: false,
    queryFn: () => (pubkey ? batcherFor(nostr, provider).load(pubkey) : Promise.resolve(null)),
  });
  return { score: settings.trustScores ? query.data ?? undefined : undefined, provider };
}
