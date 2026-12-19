import { useEffect } from 'react';

import { BoardFrame } from '@/components/games/three/BoardFrame';
import { SnakesScene } from '@/components/games/three/snakesScene';
import { useBoard3D } from '@/components/games/three/useBoard3D';
import { PLAYER_COLORS } from '@/lib/games/combs';
import { type DiceState, type SnakesBoard as Board, SNAKES_END, SNAKES_JUMPS } from '@/lib/games/dice';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** The centre of a square (1 to 100): rows run back and forth from the bottom left. */
function centre(square: number): [number, number] {
  const row = Math.floor((square - 1) / 10);
  const column = (square - 1) % 10;
  return [(row % 2 === 0 ? column : 9 - column) * 10 + 5, (9 - row) * 10 + 5];
}

const JUMPS = Object.entries(SNAKES_JUMPS).map(([from, to]) => ({ from: Number(from), to }));
/** Small shifts so pieces on one square do not hide each other. */
const SHIFTS: [number, number][] = [[-2, -2], [2, -2], [-2, 2], [2, 2]];

function Ladder({ from, to }: { from: number; to: number }) {
  const [x1, y1] = centre(from);
  const [x2, y2] = centre(to);
  const length = Math.hypot(x2 - x1, y2 - y1);
  const [nx, ny] = [-(y2 - y1) / length * 1.6, (x2 - x1) / length * 1.6];
  const rungs = Math.max(2, Math.round(length / 5));
  return (
    <g className="stroke-amber-800 dark:stroke-amber-700" strokeWidth="0.9" strokeLinecap="round">
      <line x1={x1 + nx} y1={y1 + ny} x2={x2 + nx} y2={y2 + ny} />
      <line x1={x1 - nx} y1={y1 - ny} x2={x2 - nx} y2={y2 - ny} />
      {Array.from({ length: rungs }, (_, index) => {
        const at = (index + 0.5) / rungs;
        const [x, y] = [x1 + (x2 - x1) * at, y1 + (y2 - y1) * at];
        return <line key={index} x1={x + nx} y1={y + ny} x2={x - nx} y2={y - ny} strokeWidth="0.7" />;
      })}
    </g>
  );
}

function Snake({ from, to, hue }: { from: number; to: number; hue: number }) {
  const [x1, y1] = centre(from);
  const [x2, y2] = centre(to);
  const length = Math.hypot(x2 - x1, y2 - y1);
  const [nx, ny] = [-(y2 - y1) / length * 6, (x2 - x1) / length * 6];
  const point = (at: number, side: number): string => `${x1 + (x2 - x1) * at + nx * side} ${y1 + (y2 - y1) * at + ny * side}`;
  const body = `M ${x1} ${y1} C ${point(0.25, 1)}, ${point(0.4, -1)}, ${point(0.55, 0)} S ${point(0.85, 1)}, ${x2} ${y2}`;
  const colour = `hsl(${hue} 65% 38%)`;
  return (
    <g>
      <path d={body} fill="none" stroke={colour} strokeWidth="2.6" strokeLinecap="round" />
      <path d={body} fill="none" stroke="hsl(50 90% 70%)" strokeWidth="0.6" strokeLinecap="round" strokeDasharray="1.5 2.5" />
      <circle cx={x1} cy={y1} r="2.1" fill={colour} />
      <circle cx={x1 - 0.8} cy={y1 - 0.6} r="0.45" className="fill-white" />
      <circle cx={x1 + 0.8} cy={y1 - 0.6} r="0.45" className="fill-white" />
    </g>
  );
}

export function SnakesBoard({ state, className }: { state: DiceState<Board>; className?: string }) {
  const waiting = state.board.pos.map((pos, index) => ({ pos, index })).filter(({ pos }) => pos === 0);
  const { canvasRef, scene, flat } = useBoard3D((canvas) => new SnakesScene(canvas));
  const { board, roll, last } = state;
  useEffect(() => {
    scene?.update({ positions: board.pos, colors: PLAYER_COLORS, jumps: SNAKES_JUMPS, roll, step: last.id });
  }, [scene, board.pos, roll, last.id]);

  return (
    <BoardFrame aspect={1.25} compactAspect={1.04} chrome={14.75} flat={flat} canvasRef={canvasRef} className={className}>
    <div className={cn('w-full select-none')} dir="ltr">
      <svg viewBox="0 0 100 100" className="w-full overflow-hidden rounded-xl shadow-sm ring-1 ring-stone-900/10 dark:ring-white/10" role="img" aria-label={t('Snakes and Ladders board')}>
        {Array.from({ length: SNAKES_END }, (_, index) => {
          const square = index + 1;
          const [x, y] = centre(square);
          return (
            <g key={square}>
              <rect x={x - 5} y={y - 5} width="10" height="10" className={(Math.floor(index / 10) + index) % 2 === 0 ? 'fill-amber-100' : 'fill-amber-200'} />
              <text x={x - 4.3} y={y - 2.2} fontSize="2.4" className="fill-amber-900/70 font-semibold">{square}</text>
            </g>
          );
        })}
        {JUMPS.filter(({ from, to }) => to > from).map(({ from, to }) => <Ladder key={from} from={from} to={to} />)}
        {JUMPS.filter(({ from, to }) => to < from).map(({ from, to }, index) => <Snake key={from} from={from} to={to} hue={[140, 350, 200, 20, 280][index % 5]} />)}
        {state.board.pos.map((pos, index) => {
          if (pos === 0) return null;
          const [x, y] = centre(pos);
          const [dx, dy] = SHIFTS[index];
          return (
            <g key={index} style={{ transform: `translate(${x + dx}px, ${y + dy}px)` }} className="motion-safe:transition-transform motion-safe:duration-700">
              <circle r="2.6" fill={PLAYER_COLORS[index]} className="stroke-stone-900" strokeWidth="0.5" />
              <text textAnchor="middle" dominantBaseline="central" fontSize="3" fontWeight="700" className="fill-stone-900">{index + 1}</text>
            </g>
          );
        })}
      </svg>
      {waiting.length > 0 && (
        <p className="mt-2 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          {t('At the start')}
          {waiting.map(({ index }) => (
            <span key={index} className="flex size-5 items-center justify-center rounded-full text-[0.625rem] font-bold text-stone-900 ring-1 ring-stone-900" style={{ background: PLAYER_COLORS[index] }}>{index + 1}</span>
          ))}
        </p>
      )}
    </div>
    </BoardFrame>
  );
}
