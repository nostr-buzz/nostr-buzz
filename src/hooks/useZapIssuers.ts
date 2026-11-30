import type { NostrEvent, NostrMetadata } from '@nostrify/nostrify';
import { useQueries, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { verifiedSymbol, verifyEvent } from 'nostr-tools/pure';
import { useEffect, useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { lookupLightningAddress, NIP05_DOMAIN, NIP05_NAME_PATTERN, nip05ServiceAvailable } from '@/lib/nip05';
import { fetchLnurlPay, lnurlOf, type LnurlPay } from '@/lib/zap';

export function signedProfileUrl(event?: NostrEvent, owner?: string): string | undefined {
  if (!event || event.kind !== 0 || event.pubkey !== owner || !verifyEvent({ ...event, [verifiedSymbol]: undefined })) return;
  try {
    return lnurlOf(JSON.parse(event.content) as NostrMetadata);
  } catch {
    return undefined;
  }
}

const refresh = { staleTime: 60_000, refetchInterval: 5 * 60_000, refetchOnWindowFocus: true, retry: 1 };
const deadline = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(10_000)]);

function combineDescriptors(results: UseQueryResult<LnurlPay>[]) {
  return {
    keys: [...new Set(results.flatMap(result => result.data?.allowsNostr && result.data.nostrPubkey ? [result.data.nostrPubkey] : []))].sort(),
    isLoading: results.some(result => result.isLoading),
    isFetching: results.some(result => result.isFetching),
    error: results.find(result => result.error)?.error ?? null,
  };
}

/** Only the signed-in user's signed profile and their active built-in address can authorize a receipt issuer. */
export function useZapIssuers() {
  const { user, event } = useCurrentUser();
  const owner = user?.pubkey;
  const profileUrl = useMemo(() => signedProfileUrl(event, owner), [event, owner]);
  const client = useQueryClient();
  const registered = useQuery({
    queryKey: ['zap-registration', owner],
    enabled: !!owner && nip05ServiceAvailable(),
    queryFn: async ({ signal }) => {
      if (!owner) return null;
      const { name, address } = await lookupLightningAddress(owner, deadline(signal));
      return name && NIP05_NAME_PATTERN.test(name) && address === `${name}@${NIP05_DOMAIN}`
        ? lnurlOf({ lud16: address }) ?? null : null;
    },
    ...refresh,
  });

  // The wallet dialog writes this unscoped cache on registration/removal. Recheck ownership at the server.
  useEffect(() => {
    if (!owner || !nip05ServiceAvailable()) return;
    return client.getQueryCache().subscribe(change => {
      if (change.type !== 'updated' || change.action.type !== 'success' || !change.action.manual) return;
      const key = change.query.queryKey;
      if (key.length === 2 && key[0] === 'wallet' && key[1] === 'address') {
        void client.invalidateQueries({ queryKey: ['zap-registration', owner], exact: true });
      }
    });
  }, [client, owner]);

  const urls = [...new Set([profileUrl, registered.data].filter((url): url is string => !!url))];
  const descriptors = useQueries({
    queries: urls.map(url => ({
      queryKey: ['lnurl-pay', url],
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchLnurlPay(url, deadline(signal)),
      ...refresh,
    })),
    combine: combineDescriptors,
  });
  const pending = !owner || (!descriptors.keys.length && (registered.isLoading || descriptors.isLoading));
  return {
    data: pending ? undefined : descriptors.keys,
    isPending: pending,
    isFetching: registered.isFetching || descriptors.isFetching,
    error: registered.error ?? descriptors.error,
  };
}
