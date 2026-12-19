import { OverlayScrollbars } from 'overlayscrollbars';

export type ScrollAxis = 'x' | 'y' | 'both';

export function attachScrollbars(viewport: HTMLElement, slot: HTMLElement, axis: ScrollAxis) {
  const touch = window.matchMedia('(pointer: coarse)').matches;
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
      // With a mouse the thumb shows while the pointer is over the pane. A finger never
      // "leaves", so there it shows while the pane moves and fades soon after.
      autoHide: touch ? 'scroll' : 'leave',
      autoHideDelay: touch ? 900 : 600,
      clickScroll: 'instant',
    },
  });
  // Editing a fixed-height textarea changes scrollHeight without resizing the field.
  const refresh = () => instance.update();
  if (viewport instanceof HTMLTextAreaElement) viewport.addEventListener('input', refresh);
  return () => {
    viewport.removeEventListener('input', refresh);
    instance.destroy();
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
