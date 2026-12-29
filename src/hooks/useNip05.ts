import { useQuery } from '@tanstack/react-query';

import { nip05DomainReady, nip05ServiceAvailable, verifyNip05 } from '@/lib/nip05';
import { keepAddress } from '@/lib/profilePath';

/** Whether free name@domain addresses can be handed out (the domain serves nostr.json). */
export function useNip05DomainReady(): boolean {
  const query = useQuery({
    queryKey: ['nip05-domain-ready'],
    enabled: nip05ServiceAvailable(),
    staleTime: 10 * 60 * 1000,
    retry: false,
    queryFn: ({ signal }) => nip05DomainReady(AbortSignal.any([signal, AbortSignal.timeout(6000)])),
  });
  return query.data === true;
}

/** Whether a profile's NIP-05 address really points to it (checked once an hour). */
export function useNip05Verified(nip05: string | undefined, pubkey: string): boolean {
  const query = useQuery({
    queryKey: ['nip05-verified', nip05 ?? '', pubkey],
    enabled: !!nip05,
    staleTime: 60 * 60 * 1000,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!nip05 || !await verifyNip05(nip05, pubkey, AbortSignal.any([signal, AbortSignal.timeout(6000)]))) return false;
      keepAddress(pubkey, nip05);
      return true;
    },
  });
  return query.data === true;
}
