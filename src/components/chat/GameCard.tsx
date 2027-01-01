import { Suspense, useState } from 'react';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { GameIcon } from '@/components/games/GameIcon';
import { gameName } from '@/lib/games/names';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useGame } from '@/hooks/useGame';
import { PLAYER_COLORS } from '@/lib/games/combs';
import { prizeOf } from '@/lib/games/prize';
import { t, tf } from '@/lib/i18n';
import { lazy } from '@/lib/lazy';

const GameDialog = lazy(() => import('@/components/games/GameDialog'));

/** A game sent to a chat: who plays, how it stands, and a button to open it. */
export function GameCard({ gameId }: { gameId: string }) {
  const { user } = useCurrentUser();
  const me = user?.pubkey ?? '';
  const { start, game, state, loading } = useGame(gameId);
  const prize = prizeOf(start);
  const chess = game?.type === 'chess';
  const [open, setOpen] = useState(false);

  const index = state ? state.setup.players.indexOf(me) : -1;
  const invited = !!state && index !== -1 && !state.joined.includes(me);
  const myTurn = !!state && state.started && !state.finished && state.turn === index && state.active[index];
  const [before, after] = t('{name} won').split('{name}');

  return (
    <div className="grid w-64 max-w-full gap-2 py-1">
      <div className="flex items-center gap-2 text-xs font-semibold">
        <GameIcon type={game?.type} className="size-4" /> <span className="min-w-0 flex-1 truncate">{gameName(game?.type)}</span>
        {prize > 0 && <span className="shrink-0 tabular-nums">🏆 {tf('{n} sats', { n: prize.toLocaleString() })}</span>}
      </div>
      {loading ? (
        <Skeleton className="h-9 w-full rounded-xl" />
      ) : !state ? (
        <p className="text-sm opacity-80">{t('Game not found')}</p>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <div className="flex -space-x-2">
              {state.setup.players.map((pubkey, position) => (
                <span key={pubkey} className="rounded-full p-0.5 ring-2 ring-background" style={{ background: PLAYER_COLORS[position] }}>
                  <UserAvatar pubkey={pubkey} className="size-7" />
                </span>
              ))}
            </div>
            <p className="min-w-0 flex-1 truncate text-sm">
              {!state.started ? tf('{n} of {total} joined', { n: state.joined.length, total: state.setup.players.length })
                : state.finished ? (game?.type === 'hokm' ? (state.winners.includes(me) ? t('Your team won!') : t('Game over'))
                  : state.winners.includes(me) && !(chess && state.winners.length > 1) ? t('You won!') : state.winners.length === 1
                  ? <>{before}<AuthorName pubkey={state.winners[0]} className="font-semibold" />{after}</> : chess ? t('Draw') : t('A tie'))
                : myTurn ? t('Your turn') : t('In play')}
            </p>
          </div>
          <Button size="sm" className="rounded-full" onClick={() => setOpen(true)}>
            {invited ? t('Join') : myTurn ? t('Play') : t('Open')}
          </Button>
        </>
      )}
      {open && (
        <Suspense fallback={null}>
          <GameDialog gameId={gameId} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
