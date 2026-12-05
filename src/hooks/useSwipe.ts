import { type RefObject, useEffect, useEffectEvent } from 'react';

export interface SwipeHandlers {
  onStart?: () => boolean | void;
  onMove: (dx: number) => void;
  /** Released after a horizontal drag. Velocity is in px/ms, negative when moving left. */
  onEnd: (dx: number, velocity: number) => void;
  onCancel: () => void;
  allowMouse?: boolean;
}

const SLOP = 10;

/** The surface uses touch-action: pan-y so that vertical movement stays native. */
export function useSwipe(ref: RefObject<HTMLElement | null>, handlers: SwipeHandlers, enabled = true): void {
  const start = useEffectEvent(() => handlers.onStart?.());
  const move = useEffectEvent((dx: number) => handlers.onMove(dx));
  const end = useEffectEvent((dx: number, velocity: number) => handlers.onEnd(dx, velocity));
  const cancel = useEffectEvent(() => handlers.onCancel());
  const allowMouse = handlers.allowMouse === true;

  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;

    let cancelTracking: (() => void) | undefined;
    let suppressClickUntil = 0;
    const swallowClick = (event: MouseEvent) => {
      if (!event.detail || performance.now() >= suppressClickUntil) return;
      event.preventDefault();
      event.stopPropagation();
    };

    const onDown = (down: PointerEvent) => {
      const mouse = down.pointerType === 'mouse';
      if (!down.isPrimary || down.button !== 0 || cancelTracking || (mouse && !allowMouse)) return;
      suppressClickUntil = 0;
      if (down.altKey || down.ctrlKey || down.metaKey || down.shiftKey) return;
      if (down.target instanceof Element && down.target.closest('input, textarea, select, audio, video, [role="slider"], [contenteditable="true"]')) return;
      const selection = mouse ? window.getSelection() : null;

      const { pointerId, clientX, clientY } = down;
      const controller = new AbortController();
      const options = { signal: controller.signal };
      let dragging = false;
      let lastX = clientX;
      let lastT = down.timeStamp;
      let velocity = 0;
      const distance = (x: number) => Math.sign(x - clientX) * Math.max(0, Math.abs(x - clientX) - SLOP);

      const stop = () => {
        controller.abort();
        cancelTracking = undefined;
        if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
      };
      const abort = () => {
        stop();
        if (dragging) {
          suppressClickUntil = performance.now() + 350;
          cancel();
        }
      };
      cancelTracking = abort;
      const onMove = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) return;
        const dx = event.clientX - clientX;
        const dy = event.clientY - clientY;
        if (!dragging) {
          if (Math.abs(dy) >= SLOP && Math.abs(dy) >= Math.abs(dx)) return stop();
          if (Math.abs(dx) <= SLOP || Math.abs(dx) < Math.abs(dy) * 1.5) return;
          if (start() === false) return stop();
          try {
            element.setPointerCapture(pointerId);
          } catch { return stop(); }
          dragging = true;
          // A normal mouse drag can start selecting before it crosses the threshold.
          // Keep modified drags available for selecting and copying message text.
          if (selection && !selection.isCollapsed && selection.containsNode(element, true)) selection.removeAllRanges();
        }
        const elapsed = event.timeStamp - lastT;
        if (elapsed > 0) velocity = velocity * 0.6 + (event.clientX - lastX) / elapsed * 0.4;
        lastX = event.clientX;
        lastT = event.timeStamp;
        move(distance(lastX));
      };
      const onUp = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) return;
        stop();
        if (!dragging) return;
        suppressClickUntil = performance.now() + 350;
        end(distance(event.clientX), event.timeStamp - lastT > 80 ? 0 : velocity);
      };

      // A mouse can leave a small bubble before its first move. Capture only after
      // recognising a drag so ordinary taps still activate the original link or button.
      window.addEventListener('pointermove', onMove, options);
      window.addEventListener('pointerup', onUp, options);
      window.addEventListener('pointercancel', event => { if (event.pointerId === pointerId) abort(); }, options);
      element.addEventListener('lostpointercapture', event => {
        if (event.target === element && event.pointerId === pointerId) abort();
      }, options);
      window.addEventListener('blur', abort, options);
      window.addEventListener('pointerdown', event => { if (event.pointerId !== pointerId) abort(); }, { ...options, capture: true });
      element.addEventListener('contextmenu', abort, options);
      if (mouse) element.addEventListener('dragstart', event => event.preventDefault(), options);
    };

    element.addEventListener('pointerdown', onDown);
    element.addEventListener('click', swallowClick, true);
    return () => {
      cancelTracking?.();
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('click', swallowClick, true);
    };
  }, [ref, enabled, allowMouse]);
}

/* ------------------------------ one open row ------------------------------ */

/** Only one list row stays swiped open at a time, like in native lists. */
let openRow: { owner: object; close: () => void } | undefined;

/** Close whichever row is open, unless it belongs to `owner`. */
export function closeOtherRows(owner?: object): void {
  if (!openRow || openRow.owner === owner) return;
  const { close } = openRow;
  openRow = undefined;
  close();
}

/** Mark `owner`'s row as the open one (closing any other). */
export function claimOpenRow(owner: object, close: () => void): void {
  closeOtherRows(owner);
  openRow = { owner, close };
}

export function releaseOpenRow(owner: object): void {
  if (openRow?.owner === owner) openRow = undefined;
}

if (typeof document !== 'undefined') {
  // Touching anywhere else, or scrolling the list, closes the open row.
  document.addEventListener(
    'pointerdown',
    (event) => {
      const inside = event.target instanceof Element && event.target.closest('[data-swipe-open]');
      if (!inside) closeOtherRows();
    },
    { capture: true, passive: true },
  );
  document.addEventListener('scroll', () => closeOtherRows(), { capture: true, passive: true });
}
