import type { NostrEvent } from '@nostrify/nostrify';
import { useQuery } from '@tanstack/react-query';
import { Crown, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { AuthorName } from '@/components/chat/UserAvatar';
import { PlayingCard, SuitMark } from '@/components/games/PlayingCard';
import { BoardFrame } from '@/components/games/three/BoardFrame';
import { HokmScene } from '@/components/games/three/hokmScene';
import { useBoard3D } from '@/components/games/three/useBoard3D';
import { Button } from '@/components/ui/button';
import type { HokmPlay } from '@/lib/games';
import { PLAYER_COLORS } from '@/lib/games/combs';
import { type HandSigner, type HokmState, openHand, playable, RANKS, requestDeal, SUITS, teamOf } from '@/lib/games/hokm';
import { cardName, suitName } from '@/lib/games/names';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Where each seat sits around the table, counted from the viewer: below, left, above, right. */
const PLACES = ['bottom-1 left-1/2 -translate-x-1/2', 'left-1 top-1/2 -translate-y-1/2', 'top-1 left-1/2 -translate-x-1/2', 'right-1 top-1/2 -translate-y-1/2'];
/** How a played card lies in front of each seat. */
const TILTS = ['rotate-2', '-rotate-6', '-rotate-3', 'rotate-6'];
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

  const played = useRef(onAct);
  useEffect(() => {
    played.current = onAct;
  });
  const { canvasRef, scene, flat } = useBoard3D((canvas) => {
    const made = new HokmScene(canvas);
    made.onCard = (card) => played.current({ type: 'card', card });
    return made;
  });
  const [focus, setFocus] = useState<string>();
  const us = mine ? teamOf(myIndex) : 0;
  const score = tf('{a} : {b}', { a: state.tricks[us], b: state.tricks[1 - us] });
  const caption = mine ? t('us : them') : t('tricks');
  const ready = busy ? '' : allowed.join(',');
  const lying = shown.map((item) => `${item.by}${item.card}`).join(',');
  const live = state.started && !state.finished;
  const fresh = state.trick.length > 0;
  const taker = state.lastTrick?.winner;
  useEffect(() => {
    if (!scene) return;
    const first = Math.max(0, myIndex);
    scene.update({
      seats: [0, 1, 2, 3].map((seat) => {
        const index = (seat + first) % 4;
        const card = lying.split(',').find((item) => item.startsWith(String(index)))?.slice(1);
        return { color: PLAYER_COLORS[index], number: index + 1, turn: live && state.turn === index, card, old: !fresh, won: !fresh && taker === index };
      }),
      score, caption, trump: state.trump, hand: held, playable: ready ? ready.split(',') : [], choosing: canPlay && !!state.trump, focus,
    });
  }, [scene, myIndex, lying, live, fresh, taker, state.turn, state.trump, score, caption, held, ready, canPlay, focus]);

  const info = (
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
  );
  // A wooden table with green felt. It is no taller than the window leaves room for.
  const table = (
    <div className="mx-auto w-full rounded-[2rem] bg-[#5a341d] p-2 shadow-lg ring-1 ring-black/40"
      style={{ maxWidth: 'min(40rem, max(15rem, calc((100dvh - 22.5rem - var(--board-extra, 0rem)) * 4 / 3)))' }}>
      <div className="relative aspect-[4/3] w-full rounded-3xl bg-[#12704a] shadow-[inset_0_2px_14px_rgba(0,0,0,0.6)] ring-1 ring-amber-200/30" role="group" aria-label={t('Table')}>
        {state.setup.players.map((pubkey, index) => {
          const played = shown.find((item) => item.by === index);
          const turn = state.started && !state.finished && state.turn === index;
          const seat = seatAt(index);
          return (
            <div key={pubkey} className={cn('absolute flex flex-col items-center gap-1', PLACES[seat])}>
              {played
                ? <PlayingCard key={played.card} card={played.card} className={cn(TILTS[seat], 'motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75 motion-safe:duration-300',
                  !state.trick.length && 'brightness-75', state.lastTrick && !state.trick.length && state.lastTrick.winner === index && 'brightness-100 ring-2 ring-amber-400')} />
                : <span className={cn('flex h-16 w-11 items-center justify-center rounded-lg border-2 border-dashed border-white/20', turn && 'border-amber-300 bg-amber-300/10 motion-safe:animate-pulse')} />}
              <span className={cn('flex size-5 items-center justify-center rounded-full text-[0.625rem] font-bold text-stone-900 ring-1 ring-stone-900', turn && 'ring-2 ring-amber-300')} style={{ background: PLAYER_COLORS[index] }} aria-hidden="true">{index + 1}</span>
            </div>
          );
        })}
        <p className="absolute inset-0 m-auto flex h-fit w-fit flex-col items-center rounded-2xl bg-black/30 px-3 py-1.5 text-center text-sm font-semibold text-white" aria-live="polite">
          <span className="tabular-nums">{tf('{a} : {b}', { a: state.tricks[mine ? teamOf(myIndex) : 0], b: state.tricks[mine ? 1 - teamOf(myIndex) : 1] })}</span>
          <span className="text-xs font-normal text-white/80">{mine ? t('us : them') : t('tricks')}</span>
        </p>
      </div>
    </div>
  );
  const chooser = (
    <div className="space-y-2 text-center" role="group" aria-label={t('Pick the trump suit')}>
      <p className="text-sm font-medium">{t('Pick the trump suit')}</p>
      <div className="flex justify-center gap-2">
        {[...SUITS].map((suit) => (
          <Button key={suit} variant="outline" className="h-14 min-w-16 rounded-xl bg-white text-3xl shadow-sm motion-safe:transition-transform hover:bg-amber-50 motion-safe:hover:scale-105 motion-safe:active:scale-95" disabled={busy} aria-label={suitName(suit)}
            onClick={() => onAct({ type: 'trump', suit })}>
            <SuitMark suit={suit} />
          </Button>
        ))}
      </div>
    </div>
  );
  // What stands in for the hand while there are no cards to show.
  const note = !state.started ? null : !dealer ? (
    <p className="text-center text-sm text-muted-foreground">{t('The card dealer is not reachable.')}</p>
  ) : !parts.has('deal') || hand.isLoading ? (
    <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" /> {t('Dealing cards')}</p>
  ) : hand.isError ? (
    <p role="alert" className="text-center text-sm text-destructive">{hand.error instanceof Error ? hand.error.message : t("Couldn't open your cards")}</p>
  ) : null;
  // The hand is one fanned row: each card shows a strip, the last one whole.
  const cards = (
    <ul dir="ltr" className="mx-auto flex max-w-md justify-center pt-4 max-sm:[zoom:1.3]" aria-label={t('Your cards')}>
      {held.map((card, index) => {
        const can = allowed.includes(card) && !busy;
        return (
          <li key={card} className={cn('h-16', index === held.length - 1 ? 'w-11 flex-none' : 'min-w-4 max-w-8 flex-1 basis-0')}>
            <button type="button" disabled={!can} aria-label={cardName(card)} onClick={() => onAct({ type: 'card', card })}
              onFocus={(event) => event.currentTarget.matches(':focus-visible') && setFocus(card)} onBlur={() => setFocus(undefined)}
              className={cn('block w-11 rounded-lg outline-none motion-safe:transition-transform motion-safe:duration-150 focus-visible:ring-4 focus-visible:ring-sky-500',
                can ? 'cursor-pointer -translate-y-2 hover:-translate-y-3.5 active:-translate-y-4' : canPlay && state.trump ? 'brightness-[0.55]' : '')}>
              <PlayingCard card={card} />
            </button>
          </li>
        );
      })}
    </ul>
  );

  if (flat) {
    return (
      <div className="space-y-3">
        {info}
        {table}
        {choosing && chooser}
        {mine && <div className="min-h-24 sm:min-h-20" aria-live="polite">{note ?? (state.started && cards)}</div>}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {info}
      <BoardFrame aspect={1.42} compactAspect={0.83} chrome={13.5} flat={false} canvasRef={canvasRef}
        overlay={(
          <>
            {choosing && <div className="absolute inset-x-0 top-[34%] mx-auto w-fit -translate-y-1/2 rounded-2xl bg-black/60 px-4 py-3 text-white shadow-lg backdrop-blur-sm">{chooser}</div>}
            {mine && note && <div aria-live="polite" className="absolute inset-x-0 bottom-[9%] mx-auto w-fit max-w-[90%] rounded-full bg-black/60 px-4 py-2 backdrop-blur-sm [&_p]:text-white">{note}</div>}
          </>
        )}>
        {table}
        {mine && !note && state.started && cards}
      </BoardFrame>
    </div>
  );
}
