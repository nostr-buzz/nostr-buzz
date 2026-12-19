import { useEffect, useMemo, useRef, useState } from 'react';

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
  useEffect(() => {
    scene?.update({ pieces, flipped: blackBelow, selected, targets: targetSquares, lastMove: state.lastMove, check: checkSquare, focus });
  }, [scene, pieces, blackBelow, selected, targetSquares, state.lastMove, checkSquare, focus]);

  return (
    // Files always run from a to h, also in right-to-left languages.
    <BoardFrame aspect={1.2} compactAspect={1.12} chrome={11} flat={flat} canvasRef={canvasRef} className={className}
      overlay={promotion && (
        <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/40" role="dialog" aria-label={t('Promote to')}>
          <div className="flex gap-2 rounded-2xl bg-background p-2 shadow-lg">
            {PROMOTIONS.map((letter) => (
              <button key={letter} type="button" className="size-14 rounded-xl bg-amber-100 p-1 outline-none hover:bg-amber-200 focus-visible:ring-4 focus-visible:ring-sky-500"
                aria-label={pieceName(myColor + letter)}
                onClick={() => { setPromoting(undefined); onMove(promotion + letter); }}>
                <img src={PICTURES[myColor + letter]} alt="" className="size-full" />
              </button>
            ))}
          </div>
        </div>
      )}>
      <div className="grid aspect-square grid-cols-8 overflow-hidden rounded-xl shadow-sm ring-1 ring-stone-900/10 dark:ring-white/10" role="group" aria-label={t('Chess board')}
        onFocus={(event) => setFocus((event.target as HTMLElement).dataset.square)} onBlur={() => setFocus(undefined)}>
        {squares.map((square, index) => {
          const code = pieces.get(square);
          const dark = (FILES.indexOf(square[0]) + Number(square[1])) % 2 === 1;
          const moved = state.lastMove?.from === square || state.lastMove?.to === square;
          const checked = state.check && code === `${sideInCheck}k`;
          const target = targets.has(square);
          const label = code ? `${square}, ${pieceName(code)}` : square;
          const content = (
            <>
              {index % 8 === 0 && <span className={cn('absolute start-0.5 top-0 text-[0.55rem] font-semibold leading-tight sm:text-[0.65rem]', dark ? 'text-amber-100' : 'text-amber-800')} aria-hidden="true">{square[1]}</span>}
              {index >= 56 && <span className={cn('absolute end-0.5 bottom-0 text-[0.55rem] font-semibold leading-tight sm:text-[0.65rem]', dark ? 'text-amber-100' : 'text-amber-800')} aria-hidden="true">{square[0]}</span>}
              {code && <img src={PICTURES[code]} alt="" draggable={false} className="pointer-events-none relative size-full" />}
              {target && (
                <span className={cn('pointer-events-none absolute rounded-full', code ? 'inset-1 border-4 border-sky-600/60' : 'size-1/4 bg-sky-600/50')} aria-hidden="true" />
              )}
            </>
          );
          const look = cn(
            'relative flex aspect-square items-center justify-center',
            dark ? 'bg-amber-600' : 'bg-amber-100',
            moved && (dark ? 'bg-lime-600' : 'bg-lime-200'),
            checked && 'bg-red-500',
            selected === square && 'bg-sky-400',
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
      </div>

    </BoardFrame>
  );
}
