import { type PointerEvent as ReactPointerEvent, type RefObject, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { cn } from '@/lib/utils';

interface Corner {
  x: 'left' | 'right';
  y: 'top' | 'bottom';
}

/** Where the last small call window was left, so the next one opens there too. */
let saved: Corner | undefined;

function firstCorner(): Corner {
  // The end of the line, where a thumb rests: right in English, left in Persian and Arabic.
  return saved ?? { x: document.documentElement.dir === 'rtl' ? 'left' : 'right', y: 'bottom' };
}

const X: Record<Corner['x'], string> = { left: 'left-3 sm:left-4', right: 'right-3 sm:right-4' };
// Clear of page headers at the top, and of composers and the bottom tab bar below.
const Y: Record<Corner['y'], string> = {
  top: 'top-[calc(env(safe-area-inset-top)+4.5rem)]',
  bottom: 'bottom-[calc(var(--mobile-nav-offset)+var(--floating-call-gap,1rem))] md:bottom-[calc(var(--safe-bottom)+6rem)]',
};

/** How far a finger may wander before a tap becomes a drag. */
const SLOP = 8;

/**
 * A small call window that floats over the app, like picture in picture: dragged anywhere,
 * it settles in the nearest corner. A tap that ends a drag doesn't press what is under it.
 */
export function useFloatingTile(ref: RefObject<HTMLElement | null>) {
  const [corner, setCorner] = useState(firstCorner);
  const swallow = useRef<((event: Event) => void) | null>(null);

  const onPointerDown = (event: ReactPointerEvent) => {
    const tile = ref.current;
    if (!tile || !event.isPrimary || event.button !== 0) return;
    if (swallow.current) tile.removeEventListener('click', swallow.current, true);
    swallow.current = null;
    const { pointerId, clientX: startX, clientY: startY } = event;
    let dragging = false;

    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      const dx = next.clientX - startX;
      const dy = next.clientY - startY;
      if (!dragging && Math.hypot(dx, dy) < SLOP) return;
      dragging = true;
      tile.style.transition = 'none';
      tile.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    const end = (last: PointerEvent) => {
      if (last.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (!dragging) return;

      const stop = (click: Event) => {
        click.preventDefault();
        click.stopPropagation();
        tile.removeEventListener('click', stop, true);
        swallow.current = null;
      };
      swallow.current = stop;
      tile.addEventListener('click', stop, true);

      const before = tile.getBoundingClientRect();
      const next: Corner = {
        x: before.left + before.width / 2 < window.innerWidth / 2 ? 'left' : 'right',
        y: before.top + before.height / 2 < window.innerHeight / 2 ? 'top' : 'bottom',
      };
      saved = next;
      flushSync(() => setCorner(next));
      tile.style.transform = '';
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        tile.style.transition = '';
        return;
      }
      // Glide from where it was let go to its corner.
      const after = tile.getBoundingClientRect();
      tile.style.transform = `translate(${before.left - after.left}px, ${before.top - after.top}px)`;
      tile.getBoundingClientRect();
      tile.style.transition = 'transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1)';
      tile.style.transform = '';
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  return {
    className: cn(
      'fixed z-[95] aspect-[3/4] w-36 touch-none overflow-hidden rounded-2xl bg-stone-900 text-white shadow-2xl shadow-black/40 ring-1 ring-white/15 select-none sm:aspect-video sm:w-64',
      'animate-in fade-in zoom-in-95 duration-200 motion-reduce:animate-none',
      X[corner.x],
      Y[corner.y],
    ),
    onPointerDown,
  };
}
