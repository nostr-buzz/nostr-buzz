import { OverlayScrollbars } from 'overlayscrollbars';

export type ScrollAxis = 'x' | 'y' | 'both';

/** Keep the native scroll target for focus, touch, scroll refs and window-based navigation. */
export function attachScrollbars(viewport: HTMLElement, slot: HTMLElement, axis: ScrollAxis) {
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
