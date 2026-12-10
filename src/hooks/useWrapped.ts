import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useBlockedSet } from '@/hooks/useBlockList';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useSocialRelays, useZapRelays } from '@/hooks/useSocial';
import { signedProfileUrl } from '@/hooks/useZapIssuers';
import { NOTE, REACTION, REPOST, ZAP_RECEIPT } from '@/lib/social/notes';
import { queryRelays } from '@/lib/social/queryRelays';
import { computeWrapped, wrappedWindow } from '@/lib/social/wrapped';
import { fetchLnurlPay, type LnurlPay } from '@/lib/zap';

type Pool = ReturnType<typeof useNostr>['nostr'];

const PAGE = 300;

/** Everything matching `filter` in its time window, newest first, a page at a time, up to `max`. */
export async function collect(nostr: Pool, relays: string[], filter: NostrFilter & { since: number; until: number }, signal: AbortSignal, max: number) {
  const found = new Map<string, NostrEvent>();
  let until = filter.until;
  for (let page = 0; page < 20 && found.size < max; page++) {
    const events = await queryRelays(nostr, relays, [{ ...filter, until, limit: PAGE }], signal, { max: 10_000 });
    signal.throwIfAborted();
    let oldest = Infinity;
    let added = 0;
    for (const event of events) {
      if (!found.has(event.id)) added++;
      found.set(event.id, event);
      oldest = Math.min(oldest, event.created_at);
    }
    if (!added || oldest <= filter.since) break;
    until = oldest - 1;
  }
  return [...found.values()];
}

/**
 * A person's year (see `computeWrapped`): their posts, reactions and reposts on their relays,
 * and zap receipts to and from them where Lightning wallets publish them.
 */
export function useWrapped(pubkey: string | undefined, year: number) {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const relays = useSocialRelays(true);
  const zapRelays = useZapRelays();
  const discovery = useDiscoveryRelays();
  const blocked = useBlockedSet();

  return useQuery({
    queryKey: ['wrapped', pubkey ?? '', year],
    enabled: !!pubkey,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      if (!pubkey) throw new Error('No account');
      const { since, until } = wrappedWindow(year);
      const window = { since, until: Math.min(until, Math.floor(Date.now() / 1000)) };

      // Who signs receipts for their wallet, from their profile's Lightning address.
      const issuer = (async () => {
        try {
          let profile = queryClient.getQueryData<{ event?: NostrEvent }>(['nostr', 'author', pubkey])?.event;
          if (!profile) {
            const found = await nostr.query([{ kinds: [0], authors: [pubkey], limit: 1 }], { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]), relays: discovery });
            profile = found.filter((event) => event.pubkey === pubkey).sort((a, b) => b.created_at - a.created_at)[0];
          }
          const url = signedProfileUrl(profile, pubkey);
          if (!url) return undefined;
          const pay = await queryClient.fetchQuery<LnurlPay>({
            queryKey: ['lnurl-pay', url],
            queryFn: ({ signal: inner }) => fetchLnurlPay(url, AbortSignal.any([inner, AbortSignal.timeout(8000)])),
            staleTime: 60_000,
          });
          return pay.allowsNostr ? pay.nostrPubkey : undefined;
        } catch {
          return undefined;
        }
      })();

      const [notes, reactions, received, sent, signer] = await Promise.all([
        collect(nostr, relays, { kinds: [NOTE], authors: [pubkey], ...window }, signal, 5000),
        collect(nostr, relays, { kinds: [REACTION, REPOST], authors: [pubkey], ...window }, signal, 5000),
        collect(nostr, zapRelays, { kinds: [ZAP_RECEIPT], '#p': [pubkey], ...window }, signal, 2000),
        collect(nostr, zapRelays, { kinds: [ZAP_RECEIPT], '#P': [pubkey], ...window }, signal, 2000),
        issuer,
      ]);
      return computeWrapped({ me: pubkey, year, notes, reactions, received, sent, issuer: signer, blocked });
    },
  });
}
