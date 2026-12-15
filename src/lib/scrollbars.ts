import { OverlayScrollbars } from 'overlayscrollbars';

export type ScrollAxis = 'x' | 'y' | 'both';

function createScrollbars(viewport: HTMLElement, slot: HTMLElement, axis: ScrollAxis) {
  const instance = OverlayScrollbars({
    target: viewport,
    elements: { viewport },
    scrollbars: { slot },
  }, {
    overflow: {
      x: axis === 'y' ? 'hidden' : 'scroll',
      y: axis === 'x' ? 'hidden' : 'scroll',
    },
    scrollbars: {
      theme: 'os-theme-buzz',
      autoHide: 'leave',
      autoHideDelay: 600,
      clickScroll: 'instant',
    },
  });
  return () => instance.destroy();
}

/** Touch screens already paint a scroll indicator and handle momentum in the viewport. */
export function attachScrollbars(viewport: HTMLElement, slot: HTMLElement, axis: ScrollAxis) {
  const desktop = window.matchMedia('(min-width: 48rem) and (hover: hover) and (pointer: fine)');
  let destroy: (() => void) | undefined;
  const sync = () => {
    if (desktop.matches) {
      destroy ??= createScrollbars(viewport, slot, axis);
    } else {
      destroy?.();
      destroy = undefined;
    }
  };
  sync();
  desktop.addEventListener('change', sync);
  return () => {
    desktop.removeEventListener('change', sync);
    destroy?.();
  };
}

const kept = new WeakMap<HTMLElement, { axis: ScrollAxis; detach: () => void }>();

/**
 * Scrollbars for an element React may hide and show again (a page kept mounted while another
 * shows). They stay attached while the element stays in the document, so showing the page
 * again does not build them anew before it can paint, and go once the element leaves it.
 */
export function keepScrollbars(viewport: HTMLElement, slot: HTMLElement, axis: ScrollAxis) {
  const current = kept.get(viewport);
  if (current?.axis !== axis) {
    current?.detach();
    kept.set(viewport, { axis, detach: attachScrollbars(viewport, slot, axis) });
  }
  return () => queueMicrotask(() => {
    if (viewport.isConnected) return;
    kept.get(viewport)?.detach();
    kept.delete(viewport);
  });
}
