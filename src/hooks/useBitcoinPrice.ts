import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { useChatSettings } from '@/hooks/useChatSettings';
import type { FiatCurrency } from '@/lib/chatWallpaper';

const amount = z.optional(z.number().positive());
const prices = z.object({
  USD: z.number().positive(), EUR: amount, GBP: amount, CAD: amount, CHF: amount, AUD: amount, JPY: amount,
  time: z.number().int().positive(),
});
const minute = 60_000;

/** The price of one bitcoin: in US dollars, and in the currency chosen in Settings (`rate`, `currency`). */
export function useBitcoinPrice() {
  const chosen = useChatSettings().settings.currency;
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
    // A currency the source left out falls back to dollars, named as such.
    select: (quote) => {
      const rate = quote[chosen];
      const currency: FiatCurrency = rate ? chosen : 'USD';
      return { ...quote, currency, rate: rate ?? quote.USD };
    },
    staleTime: minute,
    refetchInterval: minute,
    refetchOnWindowFocus: true,
    gcTime: 10 * minute,
    retry: false,
  });
}
