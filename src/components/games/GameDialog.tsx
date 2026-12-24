import type { NostrEvent } from '@nostrify/nostrify';
import { useQuery } from '@tanstack/react-query';
import { Handshake, Loader2, LogOut, MessageCircle, Mic, MicOff, Phone, PhoneOff, SkipForward, Trophy, Zap } from 'lucide-react';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { ChessBoard } from '@/components/games/ChessBoard';
import { CombsBoard } from '@/components/games/CombsBoard';
import { DicePanel } from '@/components/games/DicePanel';
import { GameCallSound } from '@/components/games/GameCall';
import { GameChat } from '@/components/games/GameChat';
import { HokmPanel } from '@/components/games/HokmPanel';
import { GameIcon } from '@/components/games/GameIcon';
import { setFlatBoards, useFlatBoards } from '@/components/games/three/useBoard3D';
import { gameHint, gameName } from '@/lib/games/names';
import { ZapDialog } from '@/components/social/ZapDialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useGame } from '@/hooks/useGame';
import { callPeople, switchDevice, useGameCall } from '@/hooks/useGameCall';
import { useGameChat } from '@/hooks/useGameChat';
import { type MeetingParticipant, useRoomMedia } from '@/components/meeting/useMeetingMedia';
import { useToast } from '@/hooks/useToast';
import type { AnyAction, Game } from '@/lib/games';
import type { ChessEnd } from '@/lib/games/chess';
import { PLAYER_COLORS, TIMEOUT_SECONDS } from '@/lib/games/combs';
import { fetchGameAwards } from '@/lib/games/points';
import { prizeOf, prizeShare } from '@/lib/games/prize';
import { t, tf } from '@/lib/i18n';
import { PUSH_SERVER } from '@/lib/push/client';
import { cn } from '@/lib/utils';

/** A sentence with a person's name in it: `template` holds `{name}`. */
function NameLine({ template, pubkey }: { template: string; pubkey: string }) {
  const [before, after] = template.split('{name}');
  return <>{before}<AuthorName pubkey={pubkey} className="font-semibold" />{after}</>;
}

/** Why a game of chess ended, when the board decided it. */
function endReason(end: ChessEnd | undefined): string | undefined {
  switch (end) {
    case 'checkmate': return t('Checkmate');
    case 'stalemate': return t('Stalemate');
    case 'repetition': return t('Same position three times');
    case 'fifty': return t('Fifty moves without progress');
    case 'material': return t('Not enough pieces to win');
    case 'agreed': return t('Draw agreed');
    default: return undefined;
  }
}

/** Each board's width over height on a wide screen, and the height (rem) the rest of its window needs. */
const BOARD_SHAPES: Record<Game['type'], [aspect: number, chrome: number]> = {
  chess: [1.2, 11],
  combs: [1.26, 11.5],
  backgammon: [1.6, 14.75],
  hokm: [1.42, 13.5],
};

/** How wide (rem) the chat beside the board is, and the gap between the two. */
const CHAT_WIDTH = 20;
const CHAT_GAP = 1;
const NOBODY: readonly string[] = [];

/**
 * The game window: players, the board, and at the end the winner, points and a zap. While the
 * game lasts its players have a chat of their own beside the board (over it, when asked for,
 * where there is no room).
 */
export default function GameDialog({ gameId, onClose }: { gameId: string; onClose: () => void }) {
  const { user } = useCurrentUser();
  const me = user?.pubkey ?? '';
  const { start, events, game, state, dealer, addEvents, loading, act } = useGame(gameId, { live: true });
  const hokm = game?.type === 'hokm' ? game.state : undefined;
  const chess = game?.type === 'chess' ? game.state : undefined;
  const { toast } = useToast();
  const [pick, setPick] = useState<{ wall: number; after: string }>();
  const [leaving, setLeaving] = useState(false);
  const flatBoards = useFlatBoards();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const myIndex = state ? state.setup.players.indexOf(me) : -1;
  const playing = !!state && myIndex !== -1 && state.active[myIndex];
  const inPlay = !!state && state.started && !state.finished;
  // The game's own chat: for its players, from the invitation until the game ends.
  const seats = state?.setup.players ?? NOBODY;
  const chatting = !!state && myIndex !== -1 && !state.finished && seats.length > 1;
  const chat = useGameChat(gameId, seats, { open: chatting, over: !!state?.finished });
  const others = useMemo(() => seats.filter((pubkey) => pubkey !== me), [seats, me]);
  // With more than one other player the call is the table's own: anyone starts it, the rest join.
  const table = chatting && others.length > 1;
  const call = useGameCall(gameId, seats, { open: table, over: !!state?.finished });
  const media = useRoomMedia(call.room);
  const voices = useMemo(() => new Map(callPeople(media, seats, me).map(({ pubkey, person }) => [pubkey, person])), [media, seats, me]);
  const newest = chat.messages.at(-1);
  // On a small window the chat opens over the board; `seen` is the newest message read there.
  const [talking, setTalking] = useState(false);
  const [seen, setSeen] = useState<string>();
  const unread = !talking && !!newest && newest.id !== seen && newest.pubkey !== me;
  const toggleChat = () => {
    setSeen(newest?.id);
    setTalking((open) => !open);
  };
  const myTurn = inPlay && playing && state.turn === myIndex;
  // A pick belongs to the position it was made in: a new move clears it.
  const selected = state && pick?.after === state.last.id ? pick.wall : undefined;
  const stalled = inPlay && playing && !myTurn && now / 1000 - state.last.at >= TIMEOUT_SECONDS;

  // Height (rem) the lines under the board take, so the board gives way and nothing needs scrolling.
  const needsJoin = !!state && !state.started && myIndex !== -1 && !state.joined.includes(me);
  // A game with a prize has one more line: over the board while it lasts, with the points after.
  const prizeLine = state && prizeOf(start) > 0 ? 2 : 0;
  const extra = prizeLine + (state?.finished && myIndex !== -1 ? (state.winners.includes(me) ? 4 : 9)
    : needsJoin || stalled ? 3.5
    : inPlay && game?.type === 'chess' && game.state.drawOffer !== -1 ? 2.5 : 0);

  // The window is as wide as its board (plus its own padding), never wider.
  const [aspect, chrome] = BOARD_SHAPES[game?.type ?? 'combs'];
  const least = (state?.setup.players.length ?? 2) > 2 ? 34 : 24;
  const width = `min(64rem, max(${least}rem, calc((100dvh - ${chrome}rem - ${extra}rem) * ${aspect} + 3rem)))`;

  const run = (action: AnyAction) => act.mutate(action, {
    onError: (error) => toast({ title: t('Could not send the move'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }),
  });
  const onPick = (wall: number) => {
    if (!myTurn || act.isPending || !state) return;
    if (selected === wall) {
      setPick(undefined);
      run({ type: 'edge', edge: wall });
    } else setPick({ wall, after: state.last.id });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-game-window="" className="max-sm:[&_[data-slot=dialog-body]]:-mx-6 max-sm:[&_[data-slot=dialog-body]]:px-6 sm:w-(--game-width) sm:max-w-[calc(100%-2rem)] lg:w-(--game-wide)"
        style={{ '--board-extra': `${extra}rem`, '--game-width': width, '--game-wide': chatting ? `calc(${width} + ${CHAT_WIDTH + CHAT_GAP}rem)` : width } as CSSProperties}>
        <DialogHeader className="flex-row flex-wrap items-center gap-x-3 gap-y-1 pe-10 text-start">
          <DialogTitle className="flex items-center gap-2 font-display text-xl whitespace-nowrap max-sm:flex-1">
            <GameIcon type={game?.type} className="size-5 shrink-0 text-amber-500" />
            {gameName(game?.type)}
          </DialogTitle>
          <DialogDescription className="sr-only">{gameHint(game?.type)}</DialogDescription>
          {game && state && (
            <p className={cn('min-w-0 truncate font-medium max-sm:order-last max-sm:basis-full max-sm:text-center sm:flex-1 sm:text-end', myTurn && 'text-amber-600 dark:text-amber-400')} role="status" aria-live="polite">
                {!state.started ? (
                  myIndex !== -1 && !state.joined.includes(me)
                    ? t('Join to start')
                    : tf('Waiting for {n} to join', { n: state.setup.players.length - state.joined.length })
                ) : state.finished ? (
                  <>
                    {endReason(chess?.end) && `${endReason(chess?.end)} · `}
                    {hokm?.end === 'cheat' && `${t('A wrong card was played')} · `}
                    {hokm ? (state.winners.includes(me) ? t('Your team won!') : myIndex === -1 ? t('Game over') : t('The other team won'))
                      : state.winners.length > 1 ? (chess ? t('Draw') : state.winners.includes(me) ? t('You won!') : t('A tie'))
                      : state.winners.includes(me) ? t('You won!')
                      : <NameLine template={t('{name} won')} pubkey={state.winners[0]} />}
                  </>
                ) : hokm && !hokm.commit ? (
                  t('Dealing cards')
                ) : hokm && !hokm.trump ? (
                  myTurn ? t('Pick the trump suit') : <NameLine template={t('{name} picks trump')} pubkey={state.setup.players[state.turn]} />
                ) : myTurn ? (
                  chess ? (chess.check ? t('Check. Your turn') : t('Your turn'))
                    : game.type === 'combs' && selected !== undefined ? t('Tap again to draw') : t('Your turn')
                ) : (
                  <NameLine template={t("{name}'s turn")} pubkey={state.setup.players[state.turn]} />
                )}
              </p>
          )}
          {chess && inPlay && playing && chess.drawOffer !== myIndex && (
            // On a phone the handshake alone, unless there is an offer to answer: the row has no room for more.
            <Button variant={chess.drawOffer === -1 ? 'outline' : 'default'} size="sm" className="h-8 rounded-full max-sm:px-2.5" disabled={act.isPending}
              aria-label={chess.drawOffer === -1 ? t('Offer draw') : t('Accept draw')} title={chess.drawOffer === -1 ? t('Offer draw') : t('Accept draw')} onClick={() => run({ type: 'draw' })}>
              <Handshake /> <span className={cn(chess.drawOffer === -1 && 'max-sm:hidden')}>{chess.drawOffer === -1 ? t('Offer draw') : t('Accept draw')}</span>
            </Button>
          )}
          {game && (
            // Flat boards read best on a phone, 3D ones on a big screen: either can be had on both.
            <Button variant="outline" size="sm" className="h-8 min-w-11 rounded-full px-2.5 font-bold tabular-nums" aria-pressed={!flatBoards}
              aria-label={flatBoards ? t('Show 3D board') : t('Show flat board')} title={flatBoards ? t('Show 3D board') : t('Show flat board')}
              onClick={() => setFlatBoards(!flatBoards)}>
              {flatBoards ? '3D' : '2D'}
            </Button>
          )}
          {chatting && (
            <Button variant={talking ? 'secondary' : 'ghost'} size="icon" className="relative size-8 rounded-full lg:hidden" aria-pressed={talking}
              aria-label={unread ? `${t('Game chat')}: ${t('New message')}` : t('Game chat')} title={t('Game chat')} onClick={toggleChat}>
              <MessageCircle />
              {unread && <span className="absolute end-0.5 top-0.5 size-2.5 rounded-full bg-amber-500 ring-2 ring-background motion-safe:animate-pulse" aria-hidden="true" />}
            </Button>
          )}
          {table && call.room && media ? (
            // On a small window the call's switches stay in reach while the chat is closed.
            <>
              <Button variant={media.local.micEnabled ? 'secondary' : 'outline'} size="icon" className="size-8 rounded-full lg:hidden" aria-pressed={!media.local.micEnabled}
                aria-label={media.local.micEnabled ? t('Mute microphone') : t('Unmute microphone')} title={media.local.micEnabled ? t('Mute microphone') : t('Unmute microphone')}
                onClick={() => call.room && void switchDevice(call.room, 'microphone', !media.local.micEnabled)}>
                {media.local.micEnabled ? <Mic /> : <MicOff />}
              </Button>
              <Button variant="destructive" size="icon" className="size-8 rounded-full lg:hidden" aria-label={t('Hang up')} title={t('Hang up')} onClick={call.leave}>
                <PhoneOff />
              </Button>
            </>
          ) : table && call.invite ? (
            <Button size="sm" className="rounded-full bg-emerald-600 text-white hover:bg-emerald-700 lg:hidden" disabled={!call.able || call.busy} onClick={() => void call.join()}>
              {call.busy ? <Loader2 className="animate-spin" /> : <Phone />} {t('Join')}
            </Button>
          ) : null}
          {inPlay && playing && (
            <Button variant="ghost" size="icon" className="size-8 rounded-full text-destructive hover:text-destructive" aria-label={t('Leave game')} title={t('Leave game')} onClick={() => setLeaving(true)}>
              <LogOut />
            </Button>
          )}
        </DialogHeader>
        <div className="relative flex min-h-0 flex-auto gap-(--chat-gap)" style={{ '--chat-gap': `${CHAT_GAP}rem`, '--chat-width': `${CHAT_WIDTH}rem` } as CSSProperties}>
        <DialogBody className="min-w-0 flex-1 space-y-3">
          {loading ? (
            <div className="space-y-3">
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="mx-auto aspect-square w-full max-w-sm rounded-3xl" />
            </div>
          ) : !game || !state ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{t('Game not found')}</p>
          ) : (
            <>
              <Players game={game} me={me} voices={voices} />
              {prizeOf(start) > 0 && !state.finished && (
                <p className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
                  <Trophy className="size-4 text-amber-500" aria-hidden="true" />
                  {tf('Prize: {n} sats', { n: prizeOf(start).toLocaleString() })}
                </p>
              )}
              {game.type === 'chess' ? (
                <ChessBoard state={game.state} myIndex={myIndex} canPlay={myTurn && !act.isPending}
                  onMove={(move) => run({ type: 'move', move })} />
              ) : game.type === 'combs' ? (
                <CombsBoard state={game.state} myIndex={myIndex} canPlay={myTurn && !act.isPending} selected={selected} onPick={onPick}
                />
              ) : game.type === 'hokm' ? (
                <HokmPanel state={game.state} myIndex={myIndex} canPlay={myTurn && !act.isPending} busy={act.isPending}
                  events={events ?? []} dealer={dealer} player={user} addEvents={addEvents} onAct={run} />
              ) : (
                <DicePanel game={game} myIndex={myIndex} canPlay={myTurn && !act.isPending} busy={act.isPending}
                  context={user && start && events ? { start, events, player: user } : undefined}
                  onPlay={(m) => run({ type: 'play', m })} />
              )}
              {chess && inPlay && chess.drawOffer !== -1 && (
                <p className="text-center text-sm text-muted-foreground" role="status">
                  {chess.drawOffer === myIndex ? t('You offered a draw') : <NameLine template={t('{name} offers a draw')} pubkey={chess.setup.players[chess.drawOffer]} />}
                </p>
              )}
              {state.finished && start && myIndex !== -1 && <GameEnd state={state} me={me} start={start} />}
            </>
          )}
        </DialogBody>
        {chatting && (
          // Beside the board on a wide window. On a small one it covers the board while open.
          <aside className={cn('lg:relative lg:block lg:w-(--chat-width) lg:shrink-0', talking ? 'absolute inset-0 z-10 bg-background max-sm:-inset-x-6 max-sm:px-6 max-lg:motion-safe:animate-in max-lg:motion-safe:fade-in max-lg:motion-safe:slide-in-from-bottom-2 max-lg:motion-safe:duration-200' : 'max-lg:hidden')}>
            <GameChat messages={chat.messages} me={me} others={others} canSend={chat.canSend} onSend={chat.send} active={talking}
              call={table ? call : undefined} media={media} players={seats} className="h-full lg:absolute lg:inset-0 lg:h-auto" />
          </aside>
        )}
        </div>
        <GameCallSound media={media} />
        {(needsJoin || stalled) && (
          <DialogFooter className="gap-2">
            {needsJoin && (
              <Button className="rounded-full" disabled={act.isPending} onClick={() => run({ type: 'join' })}>
                {act.isPending && <Loader2 className="animate-spin" />} {t('Join')}
              </Button>
            )}
            {stalled && (
              <Button variant="outline" className="rounded-full" disabled={act.isPending}
                onClick={() => run({ type: 'timeout', player: state.setup.players[state.turn] })}>
                <SkipForward /> {t('Skip (no move for a day)')}
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>

      <AlertDialog open={leaving} onOpenChange={setLeaving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Leave this game?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>{t("You can't come back to it.")}</AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => run({ type: 'resign' })}>
              {t('Leave')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}

function Players({ game, me, voices }: { game: Game; me: string; voices: ReadonlyMap<string, MeetingParticipant> }) {
  const { state } = game;
  const inPlay = state.started && !state.finished;
  return (
    <ul className={cn('grid grid-cols-2 gap-2', state.setup.players.length > 2 && 'sm:grid-cols-4')}>
      {state.setup.players.map((pubkey, index) => (
        <li key={pubkey}
          className={cn('flex min-w-0 items-center gap-2 rounded-xl border px-2 py-1.5 transition-colors',
            inPlay && state.turn === index && 'border-amber-500 bg-amber-50 motion-safe:animate-[turn-glow_1.8s_ease-in-out_infinite] dark:bg-amber-400/10',
            !state.active[index] && 'opacity-50')}
          aria-current={inPlay && state.turn === index ? 'step' : undefined}>
          <span className={cn('relative shrink-0 rounded-full ring-2 ring-transparent transition-shadow motion-reduce:transition-none', voices.get(pubkey)?.speaking && voices.get(pubkey)?.micEnabled && 'ring-emerald-500')}>
            <UserAvatar pubkey={pubkey} className="size-8" />
            <span className="absolute -end-1 -bottom-1 flex size-4 items-center justify-center rounded-full text-[0.625rem] font-bold text-stone-900 ring-2 ring-background"
              style={{ background: PLAYER_COLORS[index] }} aria-hidden="true">
              {index + 1}
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">
              <AuthorName pubkey={pubkey} />{pubkey === me && <span className="text-muted-foreground"> {t('(you)')}</span>}
            </span>
            <span className="block text-xs text-muted-foreground">
              {!state.joined.includes(pubkey) ? t('Invited') : !state.active[index] ? t('Left')
                : game.type === 'chess' ? (index === game.state.setup.white ? t('White') : t('Black'))
                : game.type === 'combs' ? tf('{n} cells', { n: game.state.scores[index] })
                : game.type === 'hokm' ? tf('{n} tricks', { n: game.state.tricks[index % 2] })
                : tf('{n} off', { n: game.state.board.off[index] })}
            </span>
          </span>
          {voices.has(pubkey) && (
            <span className="shrink-0 text-muted-foreground" role="img" aria-label={voices.get(pubkey)?.micEnabled ? t('Microphone on') : t('Microphone off')}>
              {voices.get(pubkey)?.micEnabled ? <Mic className="size-3.5" /> : <MicOff className="size-3.5" />}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Points for this game, and for those who lost, the winner's wallet. */
function GameEnd({ state, me, start }: { state: Game['state']; me: string; start: NostrEvent }) {
  const gameId = state.setup.id;
  const awards = useQuery({
    queryKey: ['game-awards', gameId],
    queryFn: ({ signal }) => fetchGameAwards(gameId, signal),
    enabled: !!PUSH_SERVER,
    staleTime: 60_000,
    retry: 1,
  });
  // A zap receipt reaches the relays a few seconds after the payment: check again then.
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
  const recheck = () => {
    for (const delay of [5000, 20_000]) timers.current.push(window.setTimeout(() => void awards.refetch(), delay));
  };

  const mine = awards.data?.awards.filter((award) => award.pubkey === me) ?? [];
  const total = awards.data?.totals[me];
  const lost = state.setup.players.includes(me) && !state.winners.includes(me);
  // The prize the game was made with: the losing side pays it together, if it likes.
  const prize = prizeOf(start);
  const share = prizeShare(prize, state.setup.players.length - state.winners.length, state.winners.length);

  return (
    <section className="space-y-3 rounded-2xl bg-amber-50 p-4 dark:bg-amber-400/10" aria-label={t('Points')}>
      <div className="flex items-center gap-2 text-sm">
        <Trophy className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        {awards.isLoading ? <Skeleton className="h-4 w-40" /> : (
          <span>
            {[
              ...mine.map((award) => award.reason === 'win' ? tf('+{n} for the win', { n: award.points }) : tf('+{n} for your zap', { n: award.points })),
              ...(mine.length === 0 ? [t('No points from this game')] : []),
              ...(total ? [tf('{n} points in all', { n: total.points })] : []),
            ].join(' · ')}
          </span>
        )}
      </div>
      {share > 0 && (
        <p className="text-sm">
          {tf('Prize: {n} sats', { n: prize.toLocaleString() })}
          {lost && <> · {tf('Your share: {n} sats. Paying is up to you.', { n: (share * state.winners.length).toLocaleString() })}</>}
        </p>
      )}
      {lost && state.winners.map((winner) => <ZapWinner key={winner} winner={winner} start={start} sats={share} onPaid={recheck} />)}
    </section>
  );
}

function ZapWinner({ winner, start, sats, onPaid }: {
  winner: string;
  start: NostrEvent;
  /** This loser's part of the prize for this winner; 0 without a prize. */
  sats: number;
  onPaid: () => void;
}) {
  const author = useAuthor(winner);
  const [zapping, setZapping] = useState(false);
  const wallet = author.data?.metadata?.lud16 || author.data?.metadata?.lud06;
  return (
    <div className="flex items-center gap-3">
      <UserAvatar pubkey={winner} className="size-10" />
      <div className="min-w-0 flex-1">
        <AuthorName pubkey={winner} className="block truncate font-medium" />
        <p className="truncate text-xs text-muted-foreground">{wallet ? t('Zap 21 sats or more for points') : author.isLoading ? '' : t('No lightning address')}</p>
      </div>
      {wallet && (
        <Button size="sm" className="shrink-0 rounded-full" onClick={() => setZapping(true)}>
          <Zap /> {sats ? tf('Zap {n}', { n: sats.toLocaleString() }) : t('Zap')}
        </Button>
      )}
      <ZapDialog open={zapping} onOpenChange={setZapping} pubkey={winner} event={start} initialSats={sats || 21} onPaid={onPaid} />
    </div>
  );
}
