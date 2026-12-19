import { useEffect, useMemo, useRef, useState } from 'react';

import { BoardFrame } from '@/components/games/three/BoardFrame';
import { CombsScene } from '@/components/games/three/combsScene';
import { useBoard3D } from '@/components/games/three/useBoard3D';

import { type GameState, makeBoard, PLAYER_COLORS } from '@/lib/games/combs';
import { tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const SIZE = 10;
const SQRT3 = Math.sqrt(3);

interface Geometry {
  viewBox: string;
  box: [number, number, number, number];
  centers: [number, number][];
  /** Each wall's two ends. */
  walls: [[number, number], [number, number]][];
  corners: [number, number][];
}

function geometry(radius: number): Geometry {
  const board = makeBoard(radius);
  const centers = board.cells.map(([q, r]): [number, number] => [SIZE * SQRT3 * (q + r / 2), SIZE * 1.5 * r]);
  const point = (cell: number, degrees: number): [number, number] => {
    const angle = (degrees * Math.PI) / 180;
    const [x, y] = centers[cell];
    return [x + SIZE * Math.cos(angle), y + SIZE * Math.sin(angle)];
  };
  // Direction d faces -60d degrees (screen y points down); its wall runs between the corners 30 degrees either side.
  const walls = board.edges.map(({ cell, dir }): [[number, number], [number, number]] => [point(cell, -60 * dir - 30), point(cell, -60 * dir + 30)]);
  const corners = new Map<string, [number, number]>();
  for (const [a, b] of walls) for (const corner of [a, b]) corners.set(corner.map((value) => value.toFixed(2)).join(','), corner);
  const xs = [...corners.values()].map(([x]) => x);
  const ys = [...corners.values()].map(([, y]) => y);
  const pad = SIZE * 0.4;
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  return {
    viewBox: `${minX} ${minY} ${Math.max(...xs) + pad - minX} ${Math.max(...ys) + pad - minY}`,
    box: [minX, minY, Math.max(...xs) + pad - minX, Math.max(...ys) + pad - minY],
    centers,
    walls,
    corners: [...corners.values()],
  };
}

const hexPoints = ([x, y]: [number, number]) =>
  Array.from({ length: 6 }, (_, i) => {
    const angle = ((60 * i - 30) * Math.PI) / 180;
    return `${(x + SIZE * 0.94 * Math.cos(angle)).toFixed(2)},${(y + SIZE * 0.94 * Math.sin(angle)).toFixed(2)}`;
  }).join(' ');

export function CombsBoard({ state, myIndex, canPlay, selected, onPick, className }: {
  state: GameState;
  /** The viewer's place in the turn order, or -1 for someone watching. */
  myIndex: number;
  canPlay: boolean;
  selected?: number;
  onPick: (wall: number) => void;
  className?: string;
}) {
  const shape = useMemo(() => geometry(state.setup.radius), [state.setup.radius]);
  const mine = PLAYER_COLORS[Math.max(0, myIndex)];
  const [, , wide, high] = shape.box;

  const tapped = useRef(onPick);
  useEffect(() => {
    tapped.current = onPick;
  });
  const { canvasRef, scene, flat } = useBoard3D((canvas) => {
    const made = new CombsScene(canvas, shape);
    made.onWall = (wall) => tapped.current(wall);
    return made;
  });
  const [focus, setFocus] = useState<number>();
  useEffect(() => {
    scene?.update({
      owner: state.owner, drawnBy: state.drawnBy, colors: PLAYER_COLORS, last: state.last.edge, selected, mine, canPlay, focus,
    });
  }, [scene, state.owner, state.drawnBy, state.last.edge, selected, mine, canPlay, focus]);
  const line = (wall: number) => {
    const [[x1, y1], [x2, y2]] = shape.walls[wall];
    return { x1, y1, x2, y2 };
  };

  return (
    <BoardFrame aspect={(wide / high) * 1.2} compactAspect={(wide / high) * 1.04} flatAspect={wide / high} chrome={11.5} flat={flat} canvasRef={canvasRef} className={className}>
    <svg viewBox={shape.viewBox} className="w-full touch-manipulation select-none"
      onFocus={(event) => setFocus(Number((event.target as SVGElement).dataset.wall))} onBlur={() => setFocus(undefined)} role="group" aria-label={tf('{n} walls left', { n: state.drawnBy.filter((by) => by === -1).length })}>
      {shape.centers.map((center, cell) => {
        const owner = state.owner[cell];
        return (
          <g key={cell}>
            <polygon
              points={hexPoints(center)}
              className={cn(owner === -1 && 'fill-amber-100/70 dark:fill-amber-400/10', 'motion-safe:transition-[fill] motion-safe:duration-500')}
              style={owner === -1 ? undefined : { fill: PLAYER_COLORS[owner], fillOpacity: 0.85 }}
            />
            {owner !== -1 && (
              <text x={center[0]} y={center[1]} textAnchor="middle" dominantBaseline="central" fontSize={SIZE * 0.7} fontWeight={700} className="fill-stone-900" aria-hidden="true">
                {owner + 1}
              </text>
            )}
          </g>
        );
      })}

      {state.drawnBy.map((by, wall) =>
        by === -1 ? (
          <line key={wall} {...line(wall)} strokeWidth={SIZE * 0.06} strokeDasharray={`${SIZE * 0.18} ${SIZE * 0.18}`} strokeLinecap="round" className="stroke-stone-400 dark:stroke-stone-500" />
        ) : null,
      )}
      {state.last.edge !== undefined && (
        <line {...line(state.last.edge)} strokeWidth={SIZE * 0.42} strokeLinecap="round" strokeOpacity={0.3}
          stroke={PLAYER_COLORS[state.drawnBy[state.last.edge]]} className="motion-safe:animate-pulse" />
      )}
      {state.drawnBy.map((by, wall) =>
        by === -1 ? null : <line key={wall} {...line(wall)} strokeWidth={SIZE * 0.17} strokeLinecap="round" stroke={PLAYER_COLORS[by]} />,
      )}
      {selected !== undefined && state.drawnBy[selected] === -1 && (
        <line {...line(selected)} strokeWidth={SIZE * 0.17} strokeLinecap="round" stroke={mine} strokeDasharray={`${SIZE * 0.3} ${SIZE * 0.15}`} />
      )}
      {shape.corners.map(([x, y], index) => (
        <circle key={index} cx={x} cy={y} r={SIZE * 0.08} className="fill-stone-600 dark:fill-stone-300" />
      ))}

      {canPlay && state.drawnBy.map((by, wall) =>
        by === -1 ? (
          <line
            key={wall}
            {...line(wall)}
            // A wide invisible stroke: on a phone the walls were about 18px wide to tap.
            // Butt ends keep each wall's target from reaching over its neighbours at the corners.
            strokeWidth={SIZE * 0.8}
            strokeLinecap="butt"
            stroke="transparent"
            className="cursor-pointer outline-none focus-visible:stroke-sky-500/40"
            role="button"
            data-wall={wall}
            tabIndex={0}
            aria-pressed={selected === wall}
            aria-label={tf('Wall {n}', { n: wall + 1 })}
            onClick={() => onPick(wall)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              onPick(wall);
            }}
          />
        ) : null,
      )}
    </svg>
    </BoardFrame>
  );
}
