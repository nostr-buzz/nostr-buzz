import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';

import { BoardFrame } from '@/components/games/three/BoardFrame';
import { ChessScene } from '@/components/games/three/chessScene';
import { useBoard3D } from '@/components/games/three/useBoard3D';
import { type ChessState, movesFrom, piecesOf } from '@/lib/games/chess';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** The piece pictures by code (wk, bq, ...), as addresses the page may load. */
const PICTURES: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>('@/assets/chess/*.svg', { eager: true, query: '?url', import: 'default' }))
    .map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -4), url]),
);

const FILES = 'abcdefgh';
const PROMOTIONS = ['q', 'r', 'b', 'n'];
/** How many of each piece a side starts with, strongest first, and what each is worth. */
const START: [letter: string, count: number, worth: number][] = [['q', 1, 9], ['r', 2, 5], ['b', 2, 3], ['n', 2, 3], ['p', 8, 1]];

/** The pieces one side has lost, and what all its pieces on the board are worth. */
function lostBy(color: string, codes: Iterable<string>): { lost: string[]; worth: number } {
  const have = new Map<string, number>();
  for (const code of codes) if (code[0] === color) have.set(code[1], (have.get(code[1]) ?? 0) + 1);
  const lost: string[] = [];
  let worth = 0;
  for (const [letter, count, value] of START) {
    worth += (have.get(letter) ?? 0) * value;
    for (let n = have.get(letter) ?? 0; n < count; n++) lost.push(color + letter);
  }
  return { lost, worth };
}

/** The pieces a side has taken, small, with how far ahead it is. Shown with the flat board. */
function Taken({ pieces, ahead, label }: { pieces: string[]; ahead: number; label: string }) {
  return (
    <p className="flex h-7 items-center px-2 sm:px-0.5" aria-label={label}>
      {pieces.map((code, index) => (
        <img key={index} src={PICTURES[code]} alt="" className={cn('size-6 drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]', index > 0 && (pieces[index - 1] === code ? '-ms-3.5' : '-ms-1.5'))} />
      ))}
      {ahead > 0 && <span className="ms-1.5 text-sm font-semibold text-muted-foreground tabular-nums">+{ahead}</span>}
    </p>
  );
}

function pieceName(code: string): string {
  const names: Record<string, string> = {
    wk: t('White king'), wq: t('White queen'), wr: t('White rook'), wb: t('White bishop'), wn: t('White knight'), wp: t('White pawn'),
    bk: t('Black king'), bq: t('Black queen'), br: t('Black rook'), bb: t('Black bishop'), bn: t('Black knight'), bp: t('Black pawn'),
  };
  return names[code] ?? '';
}

export function ChessBoard({ state, myIndex, canPlay, onMove, className }: {
  state: ChessState;
  /** The viewer's place among the players, or -1 for someone watching. */
  myIndex: number;
  canPlay: boolean;
  /** A move as its two squares, plus the new piece's letter when a pawn is promoted. */
  onMove: (move: string) => void;
  className?: string;
}) {
  const { fen, setup } = state;
  const blackBelow = myIndex !== -1 && myIndex !== setup.white;
  const myColor = myIndex === -1 ? '' : myIndex === setup.white ? 'w' : 'b';
  const pieces = useMemo(() => new Map(piecesOf(fen).map((piece) => [piece.square, piece.code])), [fen]);
  // A choice belongs to the position it was made in: a new move clears it.
  const [pick, setPick] = useState<{ square: string; after: string }>();
  const [promoting, setPromoting] = useState<{ move: string; after: string }>();
  const selected = canPlay && pick?.after === fen ? pick.square : undefined;
  const promotion = canPlay && promoting?.after === fen ? promoting.move : undefined;
  const targets = useMemo(() => new Map((selected ? movesFrom(fen, selected) : []).map((move) => [move.to, move.promotes])), [fen, selected]);
  const sideInCheck = fen.split(' ')[1];

  const squares = useMemo(() => {
    const list: string[] = [];
    for (let row = 0; row < 8; row++) {
      for (let column = 0; column < 8; column++) {
        list.push(blackBelow ? `${FILES[7 - column]}${row + 1}` : `${FILES[column]}${8 - row}`);
      }
    }
    return list;
  }, [blackBelow]);

  const onSquare = (square: string) => {
    if (!canPlay) return;
    if (selected && targets.has(square)) {
      setPick(undefined);
      if (targets.get(square)) setPromoting({ move: selected + square, after: fen });
      else onMove(selected + square);
    } else if (pieces.get(square)?.[0] === myColor && square !== selected) {
      setPromoting(undefined);
      setPick({ square, after: fen });
    } else {
      setPick(undefined);
    }
  };

  const tapped = useRef(onSquare);
  useEffect(() => {
    tapped.current = onSquare;
  });
  const { canvasRef, scene, flat } = useBoard3D((canvas) => {
    const made = new ChessScene(canvas);
    made.onSquare = (square) => tapped.current(square);
    return made;
  });
  // The square the keyboard is on, to show in the 3D picture.
  const [focus, setFocus] = useState<string>();
  const checkSquare = useMemo(() => {
    if (!state.check) return undefined;
    for (const [square, code] of pieces) if (code === `${sideInCheck}k`) return square;
    return undefined;
  }, [state.check, pieces, sideInCheck]);
  const targetSquares = useMemo(() => [...targets.keys()], [targets]);
  // What each side has taken, for the lines above and below the flat board.
  const below = blackBelow ? 'b' : 'w';
  const above = below === 'w' ? 'b' : 'w';
  const taken = useMemo(() => ({ w: lostBy('w', pieces.values()), b: lostBy('b', pieces.values()) }), [pieces]);
  useEffect(() => {
    scene?.update({ pieces, flipped: blackBelow, selected, targets: targetSquares, lastMove: state.lastMove, check: checkSquare, focus });
  }, [scene, pieces, blackBelow, selected, targetSquares, state.lastMove, checkSquare, focus]);

  return (
    // Files always run from a to h, also in right-to-left languages.
    <BoardFrame aspect={1.2} compactAspect={1} chrome={flat ? 15.5 : 11} flat={flat} canvasRef={canvasRef} className={className}
      overlay={promotion && (
        <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/40" role="dialog" aria-label={t('Promote to')}>
          <div className="flex gap-2 rounded-2xl bg-background p-2 shadow-lg">
            {PROMOTIONS.map((letter) => (
              <button key={letter} type="button" className="size-16 rounded-xl bg-[#f0d9b5] p-1 outline-none motion-safe:transition-transform hover:bg-[#e6c998] active:scale-95 focus-visible:ring-4 focus-visible:ring-sky-500"
                aria-label={pieceName(myColor + letter)}
                onClick={() => { setPromoting(undefined); onMove(promotion + letter); }}>
                <img src={PICTURES[myColor + letter]} alt="" className="size-full" />
              </button>
            ))}
          </div>
        </div>
      )}>
      {flat && <Taken pieces={taken[below].lost} ahead={taken[above].worth - taken[below].worth} label={t('Taken pieces')} />}
      {/* A dark wooden rim around the squares; on a phone the board runs from edge to edge instead. */}
      <div className="bg-[#3b2416] shadow-lg ring-1 ring-black/40 sm:rounded-2xl sm:p-2">
      <div className="relative grid aspect-square grid-cols-8 overflow-hidden sm:rounded-lg" role="group" aria-label={t('Chess board')}
        onFocus={(event) => setFocus((event.target as HTMLElement).dataset.square)} onBlur={() => setFocus(undefined)}>
        {squares.map((square, index) => {
          const code = pieces.get(square);
          const dark = (FILES.indexOf(square[0]) + Number(square[1])) % 2 === 1;
          const moved = state.lastMove?.from === square || state.lastMove?.to === square;
          const checked = state.check && code === `${sideInCheck}k`;
          const target = targets.has(square);
          const label = code ? `${square}, ${pieceName(code)}` : square;
          // The piece that just moved slides in from the square it left.
          const cameFrom = state.lastMove?.to === square ? squares.indexOf(state.lastMove.from) : -1;
          const slide = cameFrom === -1 ? undefined : {
            '--slide-x': `${((cameFrom % 8) - (index % 8)) * 100}%`,
            '--slide-y': `${(Math.floor(cameFrom / 8) - Math.floor(index / 8)) * 100}%`,
          } as CSSProperties;
          const content = (
            <>
              {index % 8 === 0 && <span className={cn('absolute start-1 top-0.5 text-[0.625rem] font-bold leading-none sm:text-xs', dark ? 'text-[#f3e2bd]' : 'text-[#9a5f30]')} aria-hidden="true">{square[1]}</span>}
              {index >= 56 && <span className={cn('absolute end-1 bottom-0.5 text-[0.625rem] font-bold leading-none sm:text-xs', dark ? 'text-[#f3e2bd]' : 'text-[#9a5f30]')} aria-hidden="true">{square[0]}</span>}
              {code && (
                <img key={cameFrom === -1 ? code : `${code}${state.lastMove?.from}`} src={PICTURES[code]} alt="" draggable={false} style={slide}
                  className={cn('pointer-events-none relative size-full drop-shadow-[0_2px_1.5px_rgba(0,0,0,0.45)] motion-safe:transition-transform motion-safe:duration-150',
                    cameFrom !== -1 && 'motion-safe:animate-[piece-slide_0.24s_cubic-bezier(0.2,0.8,0.2,1)]', selected === square && 'scale-110')} />
              )}
              {target && (
                <span className={cn('pointer-events-none absolute rounded-full motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-50 motion-safe:duration-150', code ? 'inset-0.5 border-[5px] border-emerald-700/55' : 'size-[30%] bg-emerald-800/45')} aria-hidden="true" />
              )}
            </>
          );
          const look = cn(
            'relative flex aspect-square items-center justify-center motion-safe:transition-colors motion-safe:duration-200',
            dark ? 'bg-[#b0703c]' : 'bg-[#f3e2bd]',
            moved && (dark ? 'bg-[#d9a520]' : 'bg-[#f6d862]'),
            checked && 'bg-red-500 shadow-[inset_0_0_14px_4px_rgba(127,29,29,0.9)]',
            selected === square && (dark ? 'bg-[#5f9a4e]' : 'bg-[#93c878]'),
            cameFrom !== -1 && 'z-10',
          );
          return canPlay ? (
            <button key={square} type="button" className={cn(look, 'cursor-pointer outline-none focus-visible:z-10 focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-sky-500')}
              data-square={square} aria-label={label} aria-pressed={selected === square} onClick={() => onSquare(square)}>
              {content}
            </button>
          ) : (
            <div key={square} className={look} role="img" aria-label={label}>{content}</div>
          );
        })}
        {/* A soft shade towards the rim gives the squares some depth. */}
        <span className="pointer-events-none absolute inset-0 shadow-[inset_0_0_28px_rgba(0,0,0,0.28)]" aria-hidden="true" />
      </div>
      </div>
      {flat && <Taken pieces={taken[above].lost} ahead={taken[below].worth - taken[above].worth} label={t('Taken pieces')} />}
    </BoardFrame>
  );
}
