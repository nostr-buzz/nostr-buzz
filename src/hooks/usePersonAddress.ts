import { useQuery, useQueryClient } from '@tanstack/react-query';
import { npubEncode } from 'nostr-tools/nip19';
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { useAuthor } from '@/hooks/useAuthor';
import { useNip05Verified } from '@/hooks/useNip05';
import { nip05Owner } from '@/lib/nip05';
import { addressOwner, cleanAddress, dropAddress, profilePath } from '@/lib/profilePath';

interface Options {
  /** What comes before the person in the page's address: "/chat" for a chat. */
  base?: string;
  /** Who this page already showed. It stays theirs even when the address changes hands. */
  stay?: string;
}

/**
 * Who a page is about, by their key or their Nostr address. The page's own address is the Nostr one
 * when its site confirms it, and the key otherwise: an old or shared link changes in place.
 */
export function usePersonAddress(code: string | undefined, address: string | undefined, { base = '', stay }: Options = {}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const { pathname, search, hash, state } = useLocation();
  const known = addressOwner(address);
  const owner = useQuery({
    queryKey: ['nip05-owner', address ?? ''], enabled: !!address, staleTime: 5 * 60_000,
    // Shown at once for someone met before, and asked again in case the address changed hands.
    initialData: known, initialDataUpdatedAt: 0,
    queryFn: async () => {
      const kept = addressOwner(address);
      const found = await nip05Owner(address!);
      if (found && kept && kept !== found) dropAddress(kept);
      // A site that is away for a moment does not take the page with it.
      return found ?? kept ?? null;
    },
  });
  const pubkey = code ?? stay ?? owner.data ?? undefined;
  const moved = !code && !!pubkey && !!owner.data && owner.data !== pubkey;
  const metadata = useAuthor(pubkey).data?.metadata;
  const claimed = cleanAddress(metadata?.nip05);
  const verified = useNip05Verified(pubkey ? metadata?.nip05 : undefined, pubkey ?? '');

  useEffect(() => {
    if (!pubkey || (!metadata && !moved)) return;
    // Their profile names another address by now, or none.
    if (metadata && address && claimed !== address && addressOwner(address) === pubkey) dropAddress(pubkey);
    const confirmed = verified && claimed && !(moved && claimed === address);
    const person = confirmed ? profilePath(pubkey) : address && (moved || claimed !== address) ? `/${npubEncode(pubkey)}` : undefined;
    const home = person && base + person;
    if (!home || home === pathname) return;
    if (confirmed) client.setQueryData(['nip05-owner', claimed], pubkey);
    navigate({ pathname: home, search, hash }, { replace: true, preventScrollReset: true, state });
  }, [pubkey, moved, metadata, address, claimed, verified, base, pathname, search, hash, state, client, navigate]);

  return { pubkey, pending: !pubkey && owner.isPending, retry: () => owner.refetch() };
}
