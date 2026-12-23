import { useEffect, useState } from 'react';

/** A video plays by itself once this much of it (or of the screen, for a tall one) is in view. */
const PLAY_AT = 0.6;
/** A video the user started keeps playing until less than this is in view. */
const HOLD_AT = 0.2;

const shares = new Map<Element, number>();
const listeners = new Map<Element, (active: boolean) => void>();
let observer: IntersectionObserver | undefined;
let current: Element | undefined;
let claimed: Element | undefined;

/** Picks the one video that may play: the user's own choice while on screen, else the most visible. */
function pick(): void {
  if (claimed && shares.has(claimed) && (shares.get(claimed) ?? 0) < HOLD_AT) claimed = undefined;
  let best = claimed;
  if (!best) {
    let top = 0;
    for (const [element, share] of shares) {
      // Equally visible videos: the one already playing goes on.
      if (share >= PLAY_AT && (share > top || (share === top && element === current))) {
        best = element;
        top = share;
      }
    }
  }
  if (best === current) return;
  const before = current;
  current = best;
  if (before) listeners.get(before)?.(false);
  if (best) listeners.get(best)?.(true);
}

function watcher(): IntersectionObserver {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!listeners.has(entry.target)) continue;
        const screen = entry.rootBounds?.height ?? 0;
        // A video taller than the screen never shows 60% of itself: count the screen it fills.
        const share = entry.isIntersecting ? Math.max(entry.intersectionRatio, screen > 0 ? entry.intersectionRect.height / screen : 0) : 0;
        shares.set(entry.target, share);
      }
      pick();
    },
    { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] },
  );
  return observer;
}

/** The user started this video: it plays instead of the most visible one while it stays on screen. */
export function claimAutoplay(element: Element): void {
  if (!listeners.has(element)) return;
  claimed = element;
  pick();
}

/** False when the user asked for less motion or less data, or the browser can't watch the screen. */
export function autoplayAllowed(): boolean {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return false;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  return nav.connection?.saveData !== true;
}

/**
 * True while `element` is the one video in a feed that may play: at least 60% in view and more
 * visible than any other. One observer watches them all, so two never play at once.
 */
export function useAutoplayInView(element: Element | null, enabled: boolean): boolean {
  const [active, setActive] = useState<Element | null>(null);

  useEffect(() => {
    if (!element || !enabled || typeof IntersectionObserver === 'undefined') return;
    listeners.set(element, (on) => setActive(on ? element : null));
    watcher().observe(element);
    return () => {
      observer?.unobserve(element);
      shares.delete(element);
      if (claimed === element) claimed = undefined;
      // Hands the turn to the next most visible video, and tells this one it stopped.
      pick();
      listeners.delete(element);
    };
  }, [element, enabled]);

  return enabled && !!element && active === element;
}
