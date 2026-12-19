import { Star } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { BoardFrame } from '@/components/games/three/BoardFrame';
import { LudoScene } from '@/components/games/three/ludoScene';
import { useBoard3D } from '@/components/games/three/useBoard3D';
import { PLAYER_COLORS } from '@/lib/games/combs';
import { type DiceState, LUDO_DONE, LUDO_SAFE, type LudoBoard as Board, ludoSeats, ludoSquare } from '@/lib/games/dice';
import { t, tf } from '@/lib/i18n';

/** The shared track as [row, column] on a 15 by 15 grid, from the first seat's start, clockwise. */
const TRACK: [number, number][] = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5], [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], [0, 7], [0, 8],
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14], [7, 14], [8, 14],
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9], [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8], [14, 7], [14, 6],
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0], [7, 0], [6, 0],
];
/** Each seat's last stretch (places 51 to 55), then its finish. */
const STRETCH: ((step: number) => [number, number])[] = [
  (step) => [7, step], (step) => [step, 7], (step) => [7, 14 - step], (step) => [14 - step, 7],
];
/** The middle of each seat's home base (column, row). */
const BASES: [number, number][] = [[3, 3], [12, 3], [12, 12], [3, 12]];
const GREY = '#a8a29e';

/** Where a piece is drawn (centre x, y in grid units). */
function place(seat: number, pos: number, token: number): [number, number] {
  if (pos === -1) return [BASES[seat][0] + (token === 0 ? -1.1 : 1.1), BASES[seat][1]];
  const [row, column] = pos <= 50 ? TRACK[ludoSquare(seat, pos)] : STRETCH[seat](pos === LUDO_DONE ? 6 : pos - 50);
  return [column + 0.5, row + 0.5];
}

const STRETCHES = STRETCH.map((cell) => [1, 2, 3, 4, 5].map(cell));

/** Empty corners keep a soft colour of their own, so the board never looks half grey. */
const SPARE = ['#e9c98a', '#a9cfe6', '#dcb0e6', '#a5d9c2'];

export function LudoBoard({ state, myIndex, movable, dice, step, onPick, className }: {
  state: DiceState<Board>;
  myIndex: number;
  /** The viewer's pieces that may move now (after their roll). */
  movable: number[];
  /** The dice to show on the board, and a mark that changes when they are rolled again. */
  dice?: number[];
  step: string;
  onPick: (token: number) => void;
  className?: string;
}) {
  const seats = ludoSeats(state.setup.players.length);
  const colourOf = (seat: number) => {
    const player = seats.indexOf(seat);
    return player === -1 ? GREY : PLAYER_COLORS[player];
  };
  // Pieces sharing a square are drawn side by side.
  const drawn = state.board.tokens.flatMap((list, player) => list.map((pos, token) => ({ player, token, pos, at: place(seats[player], pos, token) })));
  const crowd = new Map<string, number>();

  const picked = useRef(onPick);
  useEffect(() => {
    picked.current = onPick;
  });
  const { canvasRef, scene, flat } = useBoard3D((canvas) => {
    const made = new LudoScene(canvas);
    made.onPiece = (token) => picked.current(token);
    return made;
  });
  const [focus, setFocus] = useState<number>();
  const players = state.setup.players.length;
  const pieces = useMemo(
    () => state.board.tokens.flatMap((list, player) => list.map((pos, token) => ({
      player, token, at: place(ludoSeats(players)[player], pos, token), home: pos === -1, movable: player === myIndex && movable.includes(token),
    }))),
    [state.board.tokens, players, myIndex, movable],
  );
  useEffect(() => {
    const seated = ludoSeats(players);
    scene?.update({
      pieces, playerColors: PLAYER_COLORS, seatColors: [0, 1, 2, 3].map((seat) => (seated.includes(seat) ? PLAYER_COLORS[seated.indexOf(seat)] : SPARE[seat])),
      track: TRACK, safe: LUDO_SAFE, stretches: STRETCHES, bases: BASES, dice, step, focus,
    });
  }, [scene, pieces, players, dice, step, focus]);

  return (
    <BoardFrame aspect={1.25} compactAspect={1.04} chrome={14.75} flat={flat} canvasRef={canvasRef} className={className}>
    <svg viewBox="0 0 15 15" className="w-full select-none overflow-hidden rounded-xl shadow-sm ring-1 ring-stone-900/10 dark:ring-white/10" role="group" aria-label={t('Ludo board')}
      onFocus={(event) => setFocus(Number((event.target as SVGElement).dataset.token))} onBlur={() => setFocus(undefined)}>
      <rect width="15" height="15" className="fill-stone-50" />
      {BASES.map(([x, y], seat) => (
        <g key={seat}>
          <rect x={x - 3} y={y - 3} width="6" height="6" fill={colourOf(seat)} />
          <rect x={x - 2.2} y={y - 1.4} width="4.4" height="2.8" rx="0.6" className="fill-white/85" />
        </g>
      ))}
      {TRACK.map(([row, column], square) => {
        const startOf = square % 13 === 0 ? square / 13 : -1;
        return (
          <g key={square}>
            <rect x={column} y={row} width="1" height="1" strokeWidth="0.04" className="stroke-stone-400" fill={startOf === -1 ? '#fff' : colourOf(startOf)} />
            {LUDO_SAFE.includes(square) && startOf === -1 && <Star x={column + 0.2} y={row + 0.2} width="0.6" height="0.6" className="text-stone-400" aria-hidden="true" />}
          </g>
        );
      })}
      {STRETCH.map((cell, seat) => [1, 2, 3, 4, 5].map((step) => {
        const [row, column] = cell(step);
        return <rect key={`${seat}-${step}`} x={column} y={row} width="1" height="1" strokeWidth="0.04" className="stroke-stone-400" fill={colourOf(seat)} />;
      }))}
      <rect x="6" y="6" width="3" height="3" className="fill-stone-200" />
      {[[6, 6, 6, 9], [6, 6, 9, 6], [9, 6, 9, 9], [6, 9, 9, 9]].map(([x1, y1, x2, y2], index) => (
        <polygon key={index} points={`${x1},${y1} ${x2},${y2} 7.5,7.5`} fill={colourOf([0, 1, 2, 3][index])} className="stroke-white" strokeWidth="0.05" />
      ))}

      {drawn.map(({ player, token, at }) => {
        const key = `${at[0]},${at[1]}`;
        const before = crowd.get(key) ?? 0;
        crowd.set(key, before + 1);
        const can = player === myIndex && movable.includes(token);
        const x = at[0] + before * 0.28;
        const piece = (
          <>
            {can && <circle r="0.52" fill="none" className="stroke-sky-500 motion-safe:animate-pulse" strokeWidth="0.12" />}
            <circle r="0.36" fill={PLAYER_COLORS[player]} className="stroke-stone-900" strokeWidth="0.07" />
            <text textAnchor="middle" dominantBaseline="central" fontSize="0.42" fontWeight="700" className="pointer-events-none fill-stone-900">{player + 1}</text>
          </>
        );
        const style = { transform: `translate(${x}px, ${at[1]}px)` };
        return can ? (
          <g key={`${player}-${token}`} style={style} role="button" tabIndex={0} className="cursor-pointer outline-none motion-safe:transition-transform motion-safe:duration-500"
            data-token={token} aria-label={tf('Move piece {n}', { n: token + 1 })}
            onClick={() => onPick(token)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              onPick(token);
            }}>
            {/* A larger target than the piece itself, for fingers. */}
            <circle r="0.75" fill="transparent" />
            {piece}
          </g>
        ) : (
          <g key={`${player}-${token}`} style={style} className="motion-safe:transition-transform motion-safe:duration-500">{piece}</g>
        );
      })}
    </svg>
    </BoardFrame>
  );
}
