import { useQuery } from '@tanstack/react-query';
import { Dices, Loader2, Undo2 } from 'lucide-react';
import { useMemo, useState } from 'react';

import { AuthorName } from '@/components/chat/UserAvatar';
import { BackgammonBoard } from '@/components/games/BackgammonBoard';
import { Die } from '@/components/games/Die';
import { LudoBoard } from '@/components/games/LudoBoard';
import { SnakesBoard } from '@/components/games/SnakesBoard';
import { Button } from '@/components/ui/button';
import type { DiceGameOf } from '@/lib/games';
import { type BackgammonStep, bgPreview, bgSequences, type DiceContext, diceFrom, ludoMovable, nextRoll } from '@/lib/games/dice';
import { t } from '@/lib/i18n';

/**
 * The board of a dice game and the player's turn: roll, then (where there is a choice) move.
 * The roll is worked out on this device from the player's secret seed; nothing is sent until
 * the move is, so closing the window and coming back shows the same dice.
 */
export function DicePanel({ game, myIndex, canPlay, busy, context, onPlay }: {
  game: DiceGameOf;
  /** The viewer's place among the players, or -1 for someone watching. */
  myIndex: number;
  /** It is the viewer's turn and nothing is being sent. */
  canPlay: boolean;
  busy: boolean;
  context?: DiceContext;
  onPlay: (m: string) => void;
}) {
  const { state } = game;
  const at = state.last.id;
  // Choices belong to the position they were made in: a new move clears them.
  const [rolledAt, setRolledAt] = useState<string>();
  const [picked, setPicked] = useState<{ steps: BackgammonStep[]; from?: number; at: string }>();
  const rolled = canPlay && rolledAt === at;

  const roll = useQuery({
    queryKey: ['game-roll', state.setup.id, at, context?.player.pubkey],
    queryFn: () => {
      if (!context) throw new Error(t('The game is still loading.'));
      return nextRoll(state, context);
    },
    enabled: rolled && game.type !== 'snakes' && !!context,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
  const dice = useMemo(
    () => (rolled && roll.data ? diceFrom(roll.data.rand, game.type === 'backgammon' ? 2 : 1) : undefined),
    [rolled, roll.data, game.type],
  );

  const steps = useMemo(() => (picked?.at === at ? picked.steps : []), [picked, at]);
  const from = picked?.at === at ? picked.from : undefined;
  const options = useMemo(
    () => (game.type === 'backgammon' && dice ? bgSequences(game.state.board, myIndex, dice) : []),
    [game, dice, myIndex],
  );
  // What may come next, given the checkers already moved this turn.
  const next = useMemo(() => {
    const fitting = options.filter((option) => steps.every((step, index) => option[index]?.from === step.from && option[index]?.to === step.to));
    const seen = new Map<string, BackgammonStep>();
    for (const option of fitting) {
      const step = option[steps.length];
      if (step) seen.set(`${step.from}/${step.to}`, step);
    }
    return [...seen.values()];
  }, [options, steps]);

  const onPoint = (point: number) => {
    const target = from === undefined ? undefined : next.find((step) => step.from === from && step.to === point);
    if (target) return setPicked({ steps: [...steps, target], at });
    const leaving = next.filter((step) => step.from === point);
    if (leaving.length === 1) setPicked({ steps: [...steps, leaving[0]], at });
    else if (leaving.length > 1) setPicked({ steps, from: point === from ? undefined : point, at });
    else setPicked({ steps, at });
  };

  const lastRoll = state.roll;
  const rollButton = (
    <Button className="rounded-full" disabled={busy || roll.isFetching} onClick={() => (game.type === 'snakes' ? onPlay('') : setRolledAt(at))}>
      {busy || roll.isFetching ? <Loader2 className="animate-spin" /> : <Dices />} {t('Roll')}
    </Button>
  );

  return (
    <div className="space-y-3">
      {game.type === 'snakes' ? (
        <SnakesBoard state={game.state} />
      ) : game.type === 'ludo' ? (
        <LudoBoard state={game.state} myIndex={myIndex} dice={dice ?? lastRoll?.dice} step={rolled ? `${at}:rolled` : at}
          movable={dice && !busy ? ludoMovable(game.state.board, myIndex, dice[0]) : []} onPick={(token) => onPlay(String(token))} />
      ) : (
        <BackgammonBoard viewer={Math.max(0, myIndex)} dice={dice ?? lastRoll?.dice} step={rolled ? `${at}:rolled` : at}
          board={dice ? bgPreview(game.state.board, myIndex, steps, dice) : game.state.board}
          sources={dice && !busy ? [...new Set(next.map((step) => step.from))] : []}
          targets={from === undefined ? [] : next.filter((step) => step.from === from).map((step) => step.to)}
          selected={from} onPoint={onPoint} />
      )}

      <div className="flex min-h-11 flex-wrap items-center justify-center gap-3" aria-live="polite">
        {dice ? (
          <>
            {dice.map((value, index) => <Die key={index} value={value} />)}
            {game.type === 'ludo' && ludoMovable(game.state.board, myIndex, dice[0]).length === 0 && (
              <Button variant="outline" className="rounded-full" disabled={busy} onClick={() => onPlay('pass')}>{t('No move. Pass')}</Button>
            )}
            {game.type === 'ludo' && ludoMovable(game.state.board, myIndex, dice[0]).length > 0 && <span className="text-sm text-muted-foreground">{t('Tap a piece')}</span>}
            {game.type === 'backgammon' && (options.length === 0 ? (
              <Button variant="outline" className="rounded-full" disabled={busy} onClick={() => onPlay('')}>{t('No move. Pass')}</Button>
            ) : (
              <>
                <Button variant="ghost" size="icon" className="rounded-full" disabled={busy || steps.length === 0} aria-label={t('Undo')}
                  onClick={() => setPicked({ steps: steps.slice(0, -1), at })}>
                  <Undo2 />
                </Button>
                <Button className="rounded-full" disabled={busy || next.length > 0}
                  onClick={() => onPlay(steps.map((step) => `${step.from}/${step.to}`).join(','))}>
                  {busy && <Loader2 className="animate-spin" />} {t('Send move')}
                </Button>
              </>
            ))}
          </>
        ) : canPlay ? rollButton : lastRoll ? (
          <>
            <span className="text-sm text-muted-foreground"><AuthorName pubkey={state.setup.players[lastRoll.by]} className="font-medium" /></span>
            {lastRoll.dice.map((value, index) => <Die key={index} value={value} className="size-8" />)}
          </>
        ) : null}
      </div>
      {roll.isError && rolled && <p role="alert" className="text-center text-sm text-destructive">{roll.error instanceof Error ? roll.error.message : t('Could not roll')}</p>}
    </div>
  );
}
