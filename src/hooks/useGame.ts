import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useCallback, useEffect, useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { t } from '@/lib/i18n';
import { type AnyAction, replayAny, stepTemplate } from '@/lib/games';
import { GAME_KIND, GAME_RELAYS, MAX_GAME_EVENTS } from '@/lib/games/combs';
import { fetchGamesKey, HOKM } from '@/lib/games/hokm';
import { queryRelays } from '@/lib/social/queryRelays';

type Pool = ReturnType<typeof useNostr>['nostr'];

/** Signatures are checked once per event object (keyed by the object, so a changed copy is checked again). */
const good = new WeakSet<NostrEvent>();
const bad = new WeakSet<NostrEvent>();
function verifyOnce(event: NostrEvent): boolean {
  if (good.has(event)) return true;
  if (bad.has(event)) return false;
  const ok = verifyEvent(event);
  (ok ? good : bad).add(event);
  return ok;
}

const gameKey = (gameId: string) => ['game', gameId] as const;

function remember(queryClient: QueryClient, gameId: string, events: readonly NostrEvent[]) {
  queryClient.setQueryData<NostrEvent[]>(gameKey(gameId), (list = []) => {
    const known = new Set(list.map((event) => event.id));
    const fresh = events.filter((event) => !known.has(event.id));
    return fresh.length ? [...list, ...fresh] : list;
  });
}

/** Publish a signed game event to the game relays and keep it in the game's cache. */
export async function publishGame(nostr: Pool, queryClient: QueryClient, gameId: string, event: NostrEvent) {
  remember(queryClient, gameId, [event]);
  await nostr.event(event, { relays: GAME_RELAYS, signal: AbortSignal.timeout(10_000) });
}

/**
 * A game (Combs or chess): its events from the game relays, replayed. `live` keeps a subscription open
 * (the game window); a chat card only loads it and checks again now and then.
 */
export function useGame(gameId: string, { live = false }: { live?: boolean } = {}) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: gameKey(gameId),
    queryFn: async ({ signal }) => {
      const found = await queryRelays(nostr, GAME_RELAYS, [{ ids: [gameId] }, { kinds: [GAME_KIND], '#e': [gameId], limit: MAX_GAME_EVENTS }], signal, { grace: 1200, max: 8000 });
      // Keep what arrived live or was just sent: a relay may not have it yet.
      const kept = queryClient.getQueryData<NostrEvent[]>(gameKey(gameId)) ?? [];
      const ids = new Set(found.map((event) => event.id));
      return [...found, ...kept.filter((event) => !ids.has(event.id))];
    },
    staleTime: 15_000,
    refetchInterval: live ? 30_000 : 60_000,
    refetchOnWindowFocus: live,
  });

  useEffect(() => {
    if (!live) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const since = Math.floor(Date.now() / 1000) - 120;
        for await (const message of nostr.group(GAME_RELAYS).req([{ kinds: [GAME_KIND], '#e': [gameId], since }], { signal: controller.signal })) {
          if (message[0] === 'EVENT') remember(queryClient, gameId, [message[2]]);
        }
      } catch {
        // Closed, or offline: the next refetch catches up.
      }
    })();
    return () => controller.abort();
  }, [live, nostr, gameId, queryClient]);

  const events = query.data;
  const start = events?.find((event) => event.id === gameId && event.kind === GAME_KIND);
  // Hokm is dealt by the nostr.buzz server: its events count only when signed by its key.
  const dealt = !!start && start.tags.some((tag) => tag[0] === 'game' && tag[1] === HOKM);
  const dealer = useQuery({ queryKey: ['games-key'], queryFn: ({ signal }) => fetchGamesKey(signal), enabled: dealt, staleTime: Infinity, retry: 1 }).data;
  const game = useMemo(
    () => (start && events && verifyOnce(start) ? replayAny(start, events, verifyOnce, dealer) : undefined),
    [start, events, dealer],
  );
  const addEvents = useCallback((found: readonly NostrEvent[]) => remember(queryClient, gameId, found), [queryClient, gameId]);
  const state = game?.state;

  const act = useMutation({
    mutationFn: async (action: AnyAction) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (!game) throw new Error(t('The game is still loading.'));
      if (!start || !events) throw new Error(t('The game is still loading.'));
      const event = await user.signer.signEvent(await stepTemplate(game, action, { start, events, player: user }));
      await publishGame(nostr, queryClient, gameId, event);
    },
  });

  return { start, events, game, state, dealer, addEvents, loading: query.isLoading, failed: query.isError, act };
}
