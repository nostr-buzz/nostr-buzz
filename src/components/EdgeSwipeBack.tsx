import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { hapticTick } from '@/lib/haptics';
import { isAppleTouchDevice } from '@/lib/visualViewport';

/** How close to the edge a swipe must start, like the system gesture. */
const EDGE = 20;
/** How far to pull before letting go goes back. */
const THRESHOLD = 72;
/** The indicator stops following the finger here. */
const MAX_PULL = 64;

function installedOnIos(): boolean {
  if (typeof window === 'undefined' || !isAppleTouchDevice()) return false;
  return window.matchMedia?.('(display-mode: standalone)').matches === true || (navigator as { standalone?: boolean }).standalone === true;
}

function canGoBack(): boolean {
  const state: unknown = window.history.state;
  const index = typeof state === 'object' && state !== null ? (state as { idx?: unknown }).idx : undefined;
  // Not while a dialog holds the page: Back there belongs to the dialog.
  return typeof index === 'number' && index > 0 && !document.body.hasAttribute('data-scroll-locked');
}

/**
 * The app on the iPhone home screen has no browser Back gesture. A swipe from the edge where
 * lines start (left, or right in Persian and Arabic) pulls a back arrow; letting go past the
 * mark goes back, like the system gesture in Safari.
 */
export function EdgeSwipeBack() {
  const indicator = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!installedOnIos()) return;
    const rtl = () => document.documentElement.dir === 'rtl';
    const atEdge = (x: number) => (rtl() ? x >= window.innerWidth - EDGE : x <= EDGE);

    let start: { x: number; y: number; time: number; id: number } | null = null;
    let pulling = false;
    let ready = false;
    let pull = 0;

    const show = (y: number) => {
      const element = indicator.current;
      if (!element) return;
      const progress = Math.min(1, pull / THRESHOLD);
      const offset = Math.min(MAX_PULL, pull * 0.6);
      // Follows the finger at once; only the color eases.
      element.style.transitionProperty = 'background-color, color';
      element.style.top = `${Math.round(y - 22)}px`;
      element.style.opacity = String(Math.min(1, progress * 1.4));
      element.style.transform = `translateX(${rtl() ? -offset : offset}px) scale(${0.7 + progress * 0.3})`;
      element.dataset.ready = String(ready);
      element.dataset.side = rtl() ? 'end' : 'start';
    };
    const hide = () => {
      const element = indicator.current;
      if (!element) return;
      element.style.transitionProperty = '';
      element.style.opacity = '0';
      element.style.transform = 'translateX(0) scale(0.7)';
      element.dataset.ready = 'false';
    };
    const reset = () => {
      start = null;
      pulling = false;
      ready = false;
      pull = 0;
    };

    // Claim an edge touch before the page sees it, so a message's own swipe doesn't start too.
    const claim = (event: PointerEvent) => {
      if (event.pointerType === 'touch' && atEdge(event.clientX) && canGoBack()) event.stopPropagation();
    };
    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (event.touches.length !== 1 || !touch || !atEdge(touch.clientX) || !canGoBack()) return;
      event.stopPropagation();
      start = { x: touch.clientX, y: touch.clientY, time: performance.now(), id: touch.identifier };
    };
    const onMove = (event: TouchEvent) => {
      if (!start) return;
      const touch = [...event.touches].find((item) => item.identifier === start?.id);
      if (!touch) return;
      const dx = (touch.clientX - start.x) * (rtl() ? -1 : 1);
      const dy = touch.clientY - start.y;
      if (!pulling) {
        // A vertical move is a scroll, not Back.
        if (Math.abs(dy) > 12 && Math.abs(dy) > dx) {
          reset();
          return;
        }
        if (dx < 10) return;
        pulling = true;
      }
      event.preventDefault();
      pull = Math.max(0, dx);
      const nowReady = pull >= THRESHOLD;
      if (nowReady && !ready) hapticTick();
      ready = nowReady;
      show(touch.clientY);
    };
    const onEnd = (event: TouchEvent) => {
      if (!start) return;
      const touch = [...event.changedTouches].find((item) => item.identifier === start?.id);
      if (!touch) return;
      const elapsed = Math.max(1, performance.now() - start.time);
      // A quick flick goes back too, before the mark.
      const flick = pull > 32 && pull / elapsed > 0.6;
      const go = pulling && (ready || flick);
      hide();
      reset();
      if (go) window.history.back();
    };
    const onCancel = () => {
      hide();
      reset();
    };

    window.addEventListener('pointerdown', claim, { capture: true });
    window.addEventListener('touchstart', onStart, { capture: true, passive: true });
    window.addEventListener('touchmove', onMove, { capture: true, passive: false });
    window.addEventListener('touchend', onEnd, { capture: true });
    window.addEventListener('touchcancel', onCancel, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', claim, { capture: true });
      window.removeEventListener('touchstart', onStart, { capture: true });
      window.removeEventListener('touchmove', onMove, { capture: true });
      window.removeEventListener('touchend', onEnd, { capture: true });
      window.removeEventListener('touchcancel', onCancel, { capture: true });
    };
  }, []);

  return (
    <div
      ref={indicator}
      aria-hidden="true"
      data-ready="false"
      data-side="start"
      style={{ opacity: 0, transform: 'translateX(0) scale(0.7)' }}
      className="pointer-events-none fixed z-[60] grid size-11 place-items-center rounded-full bg-background/95 text-foreground shadow-lg ring-1 ring-border backdrop-blur-sm transition-[opacity,transform,background-color,color] duration-150 ease-out data-[ready=true]:bg-primary data-[ready=true]:text-primary-foreground data-[ready=true]:ring-primary data-[side=end]:right-2 data-[side=start]:left-2 motion-reduce:transition-none"
    >
      <ArrowLeft className="size-5" />
    </div>
  );
}
