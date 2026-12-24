import { useEffect, useMemo, useRef, useState } from 'react';

import { BackgammonScene } from '@/components/games/three/backgammonScene';
import { BoardFrame } from '@/components/games/three/BoardFrame';
import { useBoard3D } from '@/components/games/three/useBoard3D';
import { PLAYER_COLORS } from '@/lib/games/combs';
import { type BackgammonBoard as Board, BG_BAR, BG_OFF } from '@/lib/games/dice';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const WIDTH = 15;
const HEIGHT = 12;
const RADIUS = 0.46;

/** The column (0 to 12, the bar is 6) of a point in the viewer's own count, and whether it is on the top row. */
function slot(point: number): { column: number; top: boolean } {
  const top = point >= 13;
  const index = top ? point - 13 : 12 - point;
  return { column: index < 6 ? index : index + 1, top };
}

/** Checkers on a point as the viewer counts it: how many and whose (player index). */
function stack(board: Board, viewer: number, point: number): { count: number; owner: number } {
  const value = board.points[viewer === 0 ? point - 1 : 24 - point];
  return { count: Math.abs(value), owner: value > 0 ? 0 : 1 };
}

function Checkers({ x, count, owner, top, from }: { x: number; count: number; owner: number; top: boolean; from: number }) {
  const shown = Math.min(count, 5);
  return (
    <>
      {Array.from({ length: shown }, (_, index) => {
        const y = top ? from + RADIUS + index * 0.92 : from - RADIUS - index * 0.92;
        return (
          <g key={index}>
            <circle cx={x} cy={y + 0.05} r={RADIUS} className="fill-black/40" />
            <circle cx={x} cy={y} r={RADIUS} fill={PLAYER_COLORS[owner]} className="stroke-stone-950" strokeWidth="0.06" />
            <circle cx={x} cy={y} r={RADIUS * 0.62} className="fill-none stroke-black/25" strokeWidth="0.07" />
          </g>
        );
      })}
      {count > 5 && (
        <text x={x} y={top ? from + RADIUS + 4 * 0.92 : from - RADIUS - 4 * 0.92} textAnchor="middle" dominantBaseline="central" fontSize="0.6" fontWeight="800" className="pointer-events-none fill-stone-950">{count}</text>
      )}
    </>
  );
}

export function BackgammonBoard({ board, viewer, sources, targets, selected, dice, step, onPoint, className }: {
  board: Board;
  /** Whose side the board is seen from (their home is at the bottom right). */
  viewer: number;
  /** Points (in the viewer's count; 25 is the bar) a checker may be picked up from now. */
  sources: number[];
  /** Points (0 is off the board) the picked checker may go to. */
  targets: number[];
  selected?: number;
  /** The dice to show on the board, and a mark that changes when they are rolled again. */
  dice?: number[];
  step: string;
  onPoint: (point: number) => void;
  className?: string;
}) {
  const other = 1 - viewer;
  const active = (point: number) => targets.includes(point) || sources.includes(point);
  const hit = (point: number, label: string, x: number, y: number, width: number, height: number) => active(point) && (
    <rect key={`hit-${point}`} x={x} y={y} width={width} height={height} rx="0.2" role="button" tabIndex={0} data-point={point} aria-label={label} aria-pressed={selected === point}
      className={cn('cursor-pointer outline-none focus-visible:stroke-sky-500', targets.includes(point) ? 'fill-emerald-400/30 stroke-emerald-300 motion-safe:animate-pulse' : 'fill-white/8 stroke-white/35 hover:fill-white/15')}
      strokeWidth="0.07"
      onClick={() => onPoint(point)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onPoint(point);
      }} />
  );

  const tapped = useRef(onPoint);
  useEffect(() => {
    tapped.current = onPoint;
  });
  const { canvasRef, scene, flat } = useBoard3D((canvas) => {
    const made = new BackgammonScene(canvas);
    made.onPoint = (point) => tapped.current(point);
    return made;
  });
  const [focus, setFocus] = useState<number>();
  const points = useMemo(
    () => Array.from({ length: 24 }, (_, index) => {
      const { count, owner } = stack(board, viewer, index + 1);
      return { count, owner: owner === viewer ? 0 : 1 };
    }),
    [board, viewer],
  );
  useEffect(() => {
    scene?.update({
      points, bar: [board.bar[viewer], board.bar[1 - viewer]], off: [board.off[viewer], board.off[1 - viewer]],
      colors: [PLAYER_COLORS[viewer], PLAYER_COLORS[1 - viewer]], sources, targets, selected, focus, dice, step,
    });
  }, [scene, points, board, viewer, sources, targets, selected, focus, dice, step]);

  return (
    <BoardFrame aspect={1.6} compactAspect={0.84} flatAspect={WIDTH / HEIGHT} chrome={14.75} flat={flat} canvasRef={canvasRef} className={className}>
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="group" aria-label={t('Backgammon board')}
      className="w-full touch-manipulation select-none overflow-hidden shadow-md ring-1 ring-black/30 sm:rounded-xl"
      onFocus={(event) => setFocus(Number((event.target as SVGElement).dataset.point))} onBlur={() => setFocus(undefined)}>
      <rect width={WIDTH} height={HEIGHT} className="fill-[#4a2c17]" />
      <rect x="0.3" y="0.3" width="12.9" height={HEIGHT - 0.6} rx="0.2" className="fill-[#1d3a31]" />
      <rect x="6.15" y="0.3" width="1" height={HEIGHT - 0.6} className="fill-[#4a2c17]" />
      <rect x="13.5" y="0.3" width="1.2" height={HEIGHT - 0.6} rx="0.2" className="fill-black/45" />

      {Array.from({ length: 24 }, (_, index) => {
        const point = index + 1;
        const { column, top } = slot(point);
        const x = 0.3 + column * 0.99 + 0.5;
        const { count, owner } = stack(board, viewer, point);
        const tip = top ? 5.3 : HEIGHT - 5.3;
        const base = top ? 0.3 : HEIGHT - 0.3;
        return (
          <g key={point}>
            <polygon points={`${x - 0.46},${base} ${x + 0.46},${base} ${x},${tip}`} className={point % 2 === 0 ? 'fill-[#b9925a]' : 'fill-[#7c2f24]'} />
            {selected === point && <polygon points={`${x - 0.46},${base} ${x + 0.46},${base} ${x},${tip}`} className="fill-sky-400/60" />}
            <Checkers x={x} count={count} owner={owner} top={top} from={base} />
            <text x={x} y={top ? 5.75 : HEIGHT - 5.75} textAnchor="middle" dominantBaseline="central" fontSize="0.4" fontWeight="600" className="fill-white/55">{point}</text>
            {hit(point, tf('Point {n}', { n: point }), x - 0.49, top ? 0.3 : HEIGHT - 5.6, 0.98, 5.3)}
          </g>
        );
      })}

      {/* The bar: the viewer's hit checkers below the middle, the other side's above. */}
      <Checkers x={6.65} count={board.bar[viewer]} owner={viewer} top={false} from={HEIGHT / 2 + 2.6} />
      <Checkers x={6.65} count={board.bar[other]} owner={other} top from={HEIGHT / 2 - 2.6} />
      {selected === BG_BAR && <rect x="6.15" y={HEIGHT / 2} width="1" height="2.7" className="fill-sky-400/50" />}
      {hit(BG_BAR, t('Bar'), 6.15, HEIGHT / 2, 1, 2.7)}

      {/* Checkers taken off the board. */}
      {[viewer, other].map((player, index) => (
        <g key={player}>
          {Array.from({ length: board.off[player] }, (_, n) => (
            <rect key={n} x="13.65" y={index === 0 ? HEIGHT - 0.75 - n * 0.33 : 0.45 + n * 0.33} width="0.9" height="0.26" rx="0.08" fill={PLAYER_COLORS[player]} className="stroke-stone-950" strokeWidth="0.04" />
          ))}
        </g>
      ))}
      {hit(BG_OFF, t('Take off the board'), 13.5, HEIGHT / 2, 1.2, HEIGHT / 2 - 0.3)}
    </svg>
    </BoardFrame>
  );
}
