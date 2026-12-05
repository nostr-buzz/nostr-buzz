import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { PUSH_SERVER } from '@/lib/push/client';

export const SUPPORT_ADDRESS = 'milad@nostr.buzz';
export const SUPPORT_LNURL = 'https://nostr.buzz/.well-known/lnurlp/milad';
const pubkey = z.string().regex(/^[0-9a-f]{64}$/);
const leaderboard = z.object({
  address: z.literal(SUPPORT_ADDRESS), recipient: pubkey, active: z.boolean(),
  supporters: z.array(z.object({ pubkey, sats: z.number().int().positive() })).max(100),
});
const boardUrl = (import.meta.env.DEV && import.meta.env.VITE_LOCAL_SUPPORTERS_URL)
  || `${PUSH_SERVER || 'https://push.nostr.buzz'}/social/supporters`;

export function useSupporters(enabled = true) {
  return useQuery({
    queryKey: ['social', 'supporters', SUPPORT_ADDRESS],
    queryFn: async ({ signal }) => {
      const res = await fetch(boardUrl, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), credentials: 'omit',
      });
      if (!res.ok) throw new Error('Supporter board unavailable');
      return leaderboard.parse(await res.json());
    },
    enabled, staleTime: 10_000, refetchInterval: 15_000, retry: 1, refetchOnWindowFocus: true,
  });
}
