import { useQuery } from '@tanstack/react-query';

import { verifyNip05 } from '@/lib/nip05';

/** Whether a profile's NIP-05 address really points to it (checked once an hour). */
export function useNip05Verified(nip05: string | undefined, pubkey: string): boolean {
  const query = useQuery({
    queryKey: ['nip05-verified', nip05 ?? '', pubkey],
    enabled: !!nip05,
    staleTime: 60 * 60 * 1000,
    retry: false,
    queryFn: ({ signal }) => (nip05 ? verifyNip05(nip05, pubkey, AbortSignal.any([signal, AbortSignal.timeout(6000)])) : false),
  });
  return query.data === true;
}
