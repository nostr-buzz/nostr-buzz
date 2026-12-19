import type { NostrEvent } from '@nostrify/nostrify';
import { useQuery } from '@tanstack/react-query';
import { Crown, Loader2 } from 'lucide-react';
import { useEffect, useMemo } from 'react';

import { AuthorName } from '@/components/chat/UserAvatar';
import { PlayingCard, SuitMark } from '@/components/games/PlayingCard';
import { Button } from '@/components/ui/button';
import type { HokmPlay } from '@/lib/games';
import { PLAYER_COLORS } from '@/lib/games/combs';
import { type HandSigner, type HokmState, openHand, playable, RANKS, requestDeal, SUITS, teamOf } from '@/lib/games/hokm';
import { cardName, suitName } from '@/lib/games/names';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Where each seat sits around the table, counted from the viewer: below, left, above, right. */
const PLACES = ['bottom-1 left-1/2 -translate-x-1/2', 'left-1 top-1/2 -translate-y-1/2', 'top-1 left-1/2 -translate-x-1/2', 'right-1 top-1/2 -translate-y-1/2'];
const sortHand = (cards: string[]) => [...cards].sort((a, b) => SUITS.indexOf(a[1]) - SUITS.indexOf(b[1]) || RANKS.indexOf(b[0]) - RANKS.indexOf(a[0]));

/**
 * A game of Hokm: the table, the trump suit and the viewer's own cards. The nostr.buzz server
 * deals; this asks it for what the game is owed (the deal, the ruler's other cards, and at the
 * end the whole deck, which proves nobody cheated).
 */
export function HokmPanel({ state, myIndex, canPlay, busy, events, dealer, player, addEvents, onAct }: {
  state: HokmState;
  /** The viewer's seat, or -1 for someone watching. */
  myIndex: number;
  /** It is the viewer's turn and nothing is being sent. */
  canPlay: boolean;
  busy: boolean;
  events: readonly NostrEvent[];
  dealer?: string;
  player?: { pubkey: string; signer: HandSigner };
  addEvents: (events: readonly NostrEvent[]) => void;
  onAct: (action: HokmPlay) => void;
}) {
  const gameId = state.setup.id;
  const mine = myIndex !== -1;
  const ruler = state.setup.hakem;
  const dealerEvents = useMemo(() => events.filter((event) => event.pubkey === dealer), [events, dealer]);
  const parts = useMemo(() => new Set(dealerEvents.map((event) => event.tags.find(([name]) => name === 'action')?.[1])), [dealerEvents]);
  // What the server still owes this game, if anything.
  const owed = !state.started ? undefined
    : !parts.has('deal') ? 'deal'
    : state.trump && !parts.has('deal2') ? 'deal2'
    : state.finished && !state.checked ? 'reveal'
    : undefined;

  const deal = useQuery({
    queryKey: ['hokm-deal', gameId, owed],
    queryFn: ({ signal }) => requestDeal(gameId, dealer ?? '', signal),
    enabled: mine && !!dealer && !!owed,
    // The server reads the game from relays, which may be a moment behind: ask again until it arrives.
    refetchInterval: 5000,
    staleTime: 0,
    retry: false,
  });
  useEffect(() => {
    if (deal.data?.length) addEvents(deal.data);
  }, [deal.data, addEvents]);

  const hand = useQuery({
    queryKey: ['hokm-hand', gameId, player?.pubkey, dealerEvents.map((event) => event.id).sort().join(',')],
    queryFn: () => (player && dealer ? openHand(dealerEvents, dealer, player.pubkey, player.signer) : []),
    enabled: mine && !!player && !!dealer && parts.has('deal'),
    staleTime: Infinity,
    retry: false,
  });
  const held = useMemo(() => sortHand((hand.data ?? []).filter((card) => !state.played.includes(card))), [hand.data, state.played]);
  const allowed = canPlay && state.trump ? playable(held, state.trick) : [];
  const choosing = canPlay && !!state.commit && !state.trump;

  // The table shows the cards being played, or the last trick while nobody has led the next.
  const shown = state.trick.length ? state.trick : state.lastTrick?.cards ?? [];
  const seatAt = (index: number) => (index - Math.max(0, myIndex) + 4) % 4;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm">
        <span className="flex items-center gap-1.5">
          {t('Trump')}:
          {state.trump ? <><SuitMark suit={state.trump} className="rounded bg-white px-1 text-lg leading-none" /> {suitName(state.trump)}</> : <span className="text-muted-foreground">{t('not named yet')}</span>}
        </span>
        <span className="flex items-center gap-1.5">
          <Crown className="size-4 text-amber-500" aria-hidden="true" />
          <AuthorName pubkey={state.setup.players[ruler]} className="max-w-32 truncate font-medium" />
        </span>
      </div>

      <div className="relative mx-auto aspect-[4/3] w-full max-w-sm rounded-3xl bg-emerald-800 shadow-inner ring-4 ring-emerald-950/40" role="group" aria-label={t('Table')}>
        {state.setup.players.map((pubkey, index) => {
          const played = shown.find((item) => item.by === index);
          const turn = state.started && !state.finished && state.turn === index;
          return (
            <div key={pubkey} className={cn('absolute flex flex-col items-center gap-1', PLACES[seatAt(index)])}>
              {played
                ? <PlayingCard card={played.card} className={cn(!state.trick.length && 'opacity-70', state.lastTrick && !state.trick.length && state.lastTrick.winner === index && 'ring-2 ring-amber-400')} />
                : <span className={cn('flex h-16 w-11 items-center justify-center rounded-lg border-2 border-dashed border-white/25', turn && 'border-amber-300 motion-safe:animate-pulse')} />}
              <span className="flex size-5 items-center justify-center rounded-full text-[0.625rem] font-bold text-stone-900 ring-1 ring-stone-900" style={{ background: PLAYER_COLORS[index] }} aria-hidden="true">{index + 1}</span>
            </div>
          );
        })}
        <p className="absolute inset-0 m-auto flex h-fit w-fit flex-col items-center text-center text-xs font-semibold text-white/90" aria-live="polite">
          <span>{tf('{a} : {b}', { a: state.tricks[mine ? teamOf(myIndex) : 0], b: state.tricks[mine ? 1 - teamOf(myIndex) : 1] })}</span>
          <span className="font-normal text-white/70">{mine ? t('us : them') : t('tricks')}</span>
        </p>
      </div>

      {choosing && (
        <div className="space-y-2 text-center" role="group" aria-label={t('Pick the trump suit')}>
          <p className="text-sm font-medium">{t('Pick the trump suit')}</p>
          <div className="flex justify-center gap-2">
            {[...SUITS].map((suit) => (
              <Button key={suit} variant="outline" className="h-12 min-w-14 rounded-xl bg-white text-2xl hover:bg-amber-50" disabled={busy} aria-label={suitName(suit)}
                onClick={() => onAct({ type: 'trump', suit })}>
                <SuitMark suit={suit} />
              </Button>
            ))}
          </div>
        </div>
      )}

      {mine && (
        <div className="min-h-16" aria-live="polite">
          {!state.started ? null : !dealer ? (
            <p className="text-center text-sm text-muted-foreground">{t('The card dealer is not reachable.')}</p>
          ) : !parts.has('deal') || hand.isLoading ? (
            <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" /> {t('Dealing cards')}</p>
          ) : hand.isError ? (
            <p role="alert" className="text-center text-sm text-destructive">{hand.error instanceof Error ? hand.error.message : t("Couldn't open your cards")}</p>
          ) : (
            <ul className="flex flex-wrap justify-center gap-1.5" aria-label={t('Your cards')}>
              {held.map((card) => {
                const can = allowed.includes(card) && !busy;
                return (
                  <li key={card}>
                    <button type="button" disabled={!can} aria-label={cardName(card)} onClick={() => onAct({ type: 'card', card })}
                      className={cn('rounded-lg outline-none motion-safe:transition-transform focus-visible:ring-4 focus-visible:ring-sky-500',
                        can ? 'cursor-pointer hover:-translate-y-1' : canPlay && state.trump ? 'opacity-45' : '')}>
                      <PlayingCard card={card} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
