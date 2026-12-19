import { RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { hapticTick } from '@/lib/haptics';
import { t } from '@/lib/i18n';
import { pageScrollTop, pageViewport } from '@/lib/keptPages';
import { cn } from '@/lib/utils';

/** How far the mark must come down before letting go refreshes. */
const THRESHOLD = 64;
/** The mark stops following the finger here. */
const MAX_PULL = 88;
/** Where the mark rests while refreshing. */
const REST = 48;
/** The spinner shows at least this long, so a fast answer still reads as done. */
const MIN_BUSY_MS = 500;

/**
 * Pull down at the top of the page to refresh, on touch screens. A round mark follows the
 * finger under the page's bar; the page itself is left to the browser, so scrolling stays native.
 */
export function PullToRefresh({ onRefresh }: { onRefresh: () => unknown }) {
  const host = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const run = useRef(onRefresh);
  useEffect(() => {
    run.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    const surface: HTMLElement | Document = pageViewport() ?? document;
    let start: { x: number; y: number } | null = null;
    let pull = 0;
    let refreshing = false;
    let armed = false;

    const show = (distance: number, animate: boolean) => {
      const element = mark.current;
      if (!element) return;
      element.style.transition = animate ? 'transform 200ms ease-out, opacity 200ms ease-out' : 'none';
      element.style.transform = `translateY(${distance}px) rotate(${refreshing ? 0 : distance * 3}deg)`;
      element.style.opacity = String(Math.min(1, distance / REST));
    };

    const onStart = (event: TouchEvent) => {
      start = null;
      pull = 0;
      armed = false;
      // Only on the page being shown, at its very top, and not under a dialog.
      if (refreshing || event.touches.length !== 1 || pageScrollTop() > 0) return;
      if (!host.current?.getClientRects().length || document.body.hasAttribute('data-scroll-locked')) return;
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    };
    const onMove = (event: TouchEvent) => {
      if (!start) return;
      const dx = event.touches[0].clientX - start.x;
      const dy = event.touches[0].clientY - start.y;
      // Scrolling down the page or swiping sideways is not a pull.
      if (dy <= 0 || (pull === 0 && Math.abs(dx) > dy) || pageScrollTop() > 0) {
        start = null;
        if (pull) show(0, true);
        pull = 0;
        return;
      }
      pull = Math.min(MAX_PULL, dy * 0.45);
      if (pull >= THRESHOLD !== armed) {
        armed = pull >= THRESHOLD;
        if (armed) hapticTick();
      }
      show(pull, false);
    };
    const onEnd = () => {
      if (!start) return;
      start = null;
      if (pull < THRESHOLD) {
        show(0, true);
        return;
      }
      refreshing = true;
      setBusy(true);
      show(REST, true);
      const began = Date.now();
      void Promise.resolve().then(() => run.current()).catch(() => undefined).then(() => {
        setTimeout(() => {
          refreshing = false;
          setBusy(false);
          show(0, true);
        }, Math.max(0, MIN_BUSY_MS - (Date.now() - began)));
      });
    };

    const options = { passive: true } as const;
    surface.addEventListener('touchstart', onStart as EventListener, options);
    surface.addEventListener('touchmove', onMove as EventListener, options);
    surface.addEventListener('touchend', onEnd, options);
    surface.addEventListener('touchcancel', onEnd, options);
    return () => {
      surface.removeEventListener('touchstart', onStart as EventListener);
      surface.removeEventListener('touchmove', onMove as EventListener);
      surface.removeEventListener('touchend', onEnd);
      surface.removeEventListener('touchcancel', onEnd);
    };
  }, []);

  return (
    <div ref={host} className="h-0">
      <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+2.5rem)] z-20 flex justify-center">
        <div ref={mark} role={busy ? 'status' : undefined} aria-label={busy ? t('Refresh') : undefined} style={{ opacity: 0 }}
          className="grid size-10 place-items-center rounded-full border bg-card text-amber-700 shadow-md dark:text-amber-400">
          <RefreshCw aria-hidden="true" className={cn('size-5', busy && 'motion-safe:animate-spin')} />
        </div>
      </div>
    </div>
  );
}
