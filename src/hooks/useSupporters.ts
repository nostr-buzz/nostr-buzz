import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { z } from 'zod';
import { PUSH_SERVER } from '@/lib/push/client';
import { relayLeaderboard, SUPPORT_ADDRESS, SUPPORT_RECIPIENT } from '@/lib/social/supporters';

const hexId = z.string().regex(/^[0-9a-f]{64}$/);
const fields = { sats: z.number().int().positive(), message: z.string().trim().max(16_384).optional() };
const leaderboard = z.object({
  address: z.literal(SUPPORT_ADDRESS), recipient: z.literal(SUPPORT_RECIPIENT), active: z.boolean(),
  supporters: z.array(z.union([
    z.object({ pubkey: hexId, ...fields }),
    z.object({ pubkey: z.null(), id: hexId, ...fields }),
  ])).max(100),
});
const boardUrl = (import.meta.env.DEV && import.meta.env.VITE_LOCAL_SUPPORTERS_URL)
  || `${PUSH_SERVER || 'https://push.nostr.buzz'}/social/supporters`;
export const SUPPORTER_BOARD_KEY = ['social', 'supporters', SUPPORT_ADDRESS, 2] as const;
const boardKey = SUPPORTER_BOARD_KEY;
export type SupporterBoard = z.infer<typeof leaderboard> & { fromRelays: boolean };

/** The supporters board from the nostr.buzz server, which also counts plain Lightning payments. */
export async function fetchSupporterBoard(signal: AbortSignal): Promise<SupporterBoard> {
  const res = await fetch(boardUrl + '?v=2', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), credentials: 'omit', cache: 'no-store',
  });
  if (!res.ok) throw new Error('Supporter board unavailable');
  return { ...leaderboard.parse(await res.json()), fromRelays: false };
}

export function useSupporters() {
  const { nostr } = useNostr();
  const client = useQueryClient();
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const stream = new EventSource(boardUrl + '/live?v=2');
    stream.onmessage = ({ data }) => {
      try {
        const snapshot = leaderboard.parse(JSON.parse(data));
        // A slower HTTP/relay read started before this settlement may still be in flight.
        void client.cancelQueries({ queryKey: boardKey, exact: true });
        client.setQueryData(boardKey, { ...snapshot, fromRelays: false });
      } catch { /* Polling remains available if a stream sends an incomplete snapshot. */ }
    };
    return () => stream.close();
  }, [client]);
  return useQuery({
    queryKey: boardKey,
    queryFn: async ({ signal }) => {
      try {
        return await fetchSupporterBoard(signal);
      } catch (error) {
        signal.throwIfAborted();
        // Ordinary Lightning payments have no public zap receipt on relays.
        if (client.getQueryData<{ fromRelays: boolean }>(boardKey)?.fromRelays === false) throw error;
        return relayLeaderboard(nostr, client, signal);
      }
    },
    staleTime: 10_000, refetchInterval: query => query.state.data?.fromRelays ? 60_000 : 15_000,
    retry: 1, refetchOnWindowFocus: true,
  });
}
