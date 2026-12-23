import { useEffect, useState } from 'react';

/**
 * Turns true once `target` comes within `margin` px of the visible part of its scroller, and
 * stays true. For work that should start shortly before something scrolls into view.
 */
export function useNearViewport(target: Element | null, margin = 600): boolean {
  // Without the observer nothing can tell: start right away, as before.
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    if (near || !target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      // The margin only reaches past the scroller's edge when the scroller is the root.
      { root: target.closest('[data-scroll-viewport]'), rootMargin: `${margin}px 0px` },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [near, target, margin]);

  return near;
}
