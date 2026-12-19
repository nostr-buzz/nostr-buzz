import type { CSSProperties, ReactNode, RefObject } from 'react';

import { cn } from '@/lib/utils';

/**
 * Where a board sits in the game window. Its size follows the window's height as well as its
 * width, so the whole board is always in view. With `flat` off it shows the 3D canvas on a dark
 * table, and keeps `children` (the flat board, with its buttons) on top of it, unseen: that is
 * what the keyboard and screen readers use. With `flat` on, the flat board is simply shown.
 */
export function BoardFrame({ aspect, compactAspect = aspect, flatAspect = 1, chrome, flat, canvasRef, overlay, children, className }: {
  /** Width over height of the 3D picture. */
  aspect: number;
  /** The same on a phone, where the board is seen from higher up. */
  compactAspect?: number;
  /** Width over height of the flat board. */
  flatAspect?: number;
  /** Height (rem) the rest of the game window needs; `--board-extra` adds to it. */
  chrome: number;
  flat: boolean;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  /** Something to show over the board, in either look. */
  overlay?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    // On a phone the board runs from edge to edge of the window.
    <div className={cn('flex justify-center', !flat && 'max-sm:mx-[calc(var(--modal-inset,1.5rem)*-1)]')}>
      <div dir="ltr" className={cn('relative select-none [--board-aspect:var(--board-compact)] sm:[--board-aspect:var(--board-wide)]', className)}
        style={{
          '--board-wide': flat ? flatAspect : aspect,
          '--board-compact': flat ? flatAspect : compactAspect,
          width: `min(100%, max(15rem, calc((100dvh - ${chrome}rem - var(--board-extra, 0rem)) * var(--board-aspect))))`,
        } as CSSProperties}>
        {flat ? children : (
          <>
            <div className="aspect-(--board-aspect) overflow-hidden bg-[radial-gradient(ellipse_at_50%_30%,#4a423b,#191614_75%)] shadow-lg ring-1 ring-black/30 sm:rounded-2xl">
              <canvas ref={canvasRef} className="block size-full touch-manipulation" aria-hidden="true" />
            </div>
            <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-0">{children}</div>
          </>
        )}
        {overlay}
      </div>
    </div>
  );
}
