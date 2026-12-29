import { Chess } from 'chess.js';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const PICTURES: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>('@/assets/chess/*.svg', { eager: true, query: '?url', import: 'default' }))
    .map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -4), url]),
);
const MAX_GAMES = 50;

interface Position { fen: string; move?: string; from?: string; to?: string }

function readGame(pgn: string): Position[] | undefined {
  try {
    const game = new Chess();
    game.loadPgn(pgn);
    const moves = game.history({ verbose: true });
    return [{ fen: moves[0]?.before ?? game.fen() }, ...moves.map((move) => ({ fen: move.after, move: move.san, from: move.from, to: move.to }))];
  } catch {
    return undefined;
  }
}

/** The pieces of a FEN position by square, a8 first. */
function pieces(fen: string): (string | undefined)[] {
  return fen.split(' ')[0].split('/').flatMap((row) => [...row].flatMap((letter) => /\d/.test(letter)
    ? Array<undefined>(Number(letter)).fill(undefined)
    : [`${letter === letter.toUpperCase() ? 'w' : 'b'}${letter.toLowerCase()}`]));
}

/** A game of chess written as PGN (NIP-64), on a board to step through. */
export function PgnBoard({ pgn }: { pgn: string }) {
  // A note may hold several games, each starting with its own headers.
  const games = useMemo(() => pgn.split(/\n\s*\n(?=\[Event\s)/).filter((game) => game.trim()).slice(0, MAX_GAMES), [pgn]);
  const [game, setGame] = useState(0);
  const positions = useMemo(() => readGame(games[game] ?? ''), [games, game]);
  const [step, setStep] = useState<number>();
  if (!positions) return <p className="mt-2 rounded-xl border border-dashed px-3 py-2 text-sm text-muted-foreground">{t('The moves of this game are not valid.')}</p>;

  const at = Math.min(step ?? positions.length - 1, positions.length - 1);
  const position = positions[at];
  const turn = Math.ceil(at / 2);
  const said = position.move ? `${turn}${at % 2 ? '.' : '...'} ${position.move}` : t('Start');
  const steps = [
    { icon: ChevronsLeft, label: t('First move'), to: 0 }, { icon: ChevronLeft, label: t('Previous move'), to: at - 1 },
    { icon: ChevronRight, label: t('Next move'), to: at + 1 }, { icon: ChevronsRight, label: t('Last move'), to: positions.length - 1 },
  ];
  return (
    <div dir="ltr" className="mt-3 w-full max-w-sm"
      onKeyDown={(event) => {
        const by = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
        if (!by) return;
        event.preventDefault();
        setStep(Math.max(0, Math.min(positions.length - 1, at + by)));
      }}>
      <div role="img" aria-label={`${t('Chess board')}: ${position.fen.split(' ')[0]}`} className="grid aspect-square grid-cols-8 overflow-hidden rounded-lg border">
        {pieces(position.fen).map((code, index) => {
          const square = `${'abcdefgh'[index % 8]}${8 - Math.floor(index / 8)}`;
          const dark = (Math.floor(index / 8) + index) % 2 === 1;
          const moved = square === position.from || square === position.to;
          return (
            <span key={square} className={cn('grid aspect-square place-items-center', dark ? 'bg-[#b0703c]' : 'bg-[#f3e2bd]', moved && (dark ? 'bg-[#d9a520]' : 'bg-[#f6d862]'))}>
              {code && <img src={PICTURES[code]} alt="" draggable={false} className="size-full" />}
            </span>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between gap-1">
        {steps.slice(0, 2).map(({ icon: Icon, label, to }) => (
          <Button key={label} type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={label} disabled={at === 0} onClick={() => setStep(to)}><Icon /></Button>
        ))}
        <span aria-live="polite" className="min-w-0 flex-1 truncate text-center text-sm font-semibold tabular-nums">{said}</span>
        {steps.slice(2).map(({ icon: Icon, label, to }) => (
          <Button key={label} type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={label} disabled={at === positions.length - 1} onClick={() => setStep(to)}><Icon /></Button>
        ))}
      </div>
      {games.length > 1 && (
        <div className="mt-1 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <Button type="button" variant="outline" size="sm" className="rounded-full" disabled={game === 0} onClick={() => { setGame(game - 1); setStep(undefined); }}>{t('Previous')}</Button>
          <span className="tabular-nums">{tf('Game {n} of {total}', { n: game + 1, total: games.length })}</span>
          <Button type="button" variant="outline" size="sm" className="rounded-full" disabled={game === games.length - 1} onClick={() => { setGame(game + 1); setStep(undefined); }}>{t('Next')}</Button>
        </div>
      )}
    </div>
  );
}
