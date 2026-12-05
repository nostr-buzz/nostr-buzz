import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { PUSH_SERVER } from '@/lib/push/client';
import { relayLeaderboard, SUPPORT_ADDRESS, SUPPORT_RECIPIENT } from '@/lib/social/supporters';

const pubkey = z.string().regex(/^[0-9a-f]{64}$/);
const leaderboard = z.object({
  address: z.literal(SUPPORT_ADDRESS), recipient: z.literal(SUPPORT_RECIPIENT), active: z.boolean(),
  supporters: z.array(z.object({ pubkey, sats: z.number().int().positive() })).max(100),
});
const boardUrl = (import.meta.env.DEV && import.meta.env.VITE_LOCAL_SUPPORTERS_URL)
  || `${PUSH_SERVER || 'https://push.nostr.buzz'}/social/supporters`;

export function useSupporters(enabled = true) {
  const { nostr } = useNostr();
  const client = useQueryClient();
  return useQuery({
    queryKey: ['social', 'supporters', SUPPORT_ADDRESS],
    queryFn: async ({ signal }) => {
      try {
        const res = await fetch(boardUrl, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]), credentials: 'omit',
        });
        if (!res.ok) throw new Error('Supporter board unavailable');
        return { ...leaderboard.parse(await res.json()), fromRelays: false };
      } catch {
        signal.throwIfAborted();
        return relayLeaderboard(nostr, client, signal);
      }
    },
    enabled, staleTime: 10_000, refetchInterval: query => query.state.data?.fromRelays ? 60_000 : 15_000,
    retry: 1, refetchOnWindowFocus: true,
  });
}
