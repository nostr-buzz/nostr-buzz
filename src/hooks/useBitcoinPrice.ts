import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

const prices = z.object({ USD: z.number().positive(), time: z.number().int().positive() });
const minute = 60_000;

export function useBitcoinPrice() {
  return useQuery({
    queryKey: ['mempool', 'btc-usd'],
    queryFn: async ({ signal }) => {
      const response = await fetch('https://mempool.space/api/v1/prices', {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw new Error('Bitcoin price unavailable.');
      return prices.parse(await response.json());
    },
    staleTime: minute,
    refetchInterval: minute,
    refetchOnWindowFocus: true,
    gcTime: 10 * minute,
    retry: false,
  });
}
