import { afterEach, expect, it, vi } from 'vitest';

import { setInstalledViewportFit, trackVisualViewport } from './visualViewport';

afterEach(() => {
  document.querySelector('meta[name="viewport"]')?.remove();
  document.documentElement.removeAttribute('data-inset-app-bottom');
  vi.unstubAllGlobals();
});

it('toggles the bottom inset without asking WebKit to resize the native viewport', () => {
  const meta = document.createElement('meta');
  meta.name = 'viewport';
  meta.content = 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content';
  document.head.append(meta);
  const observer = new MutationObserver(() => {});
  observer.observe(meta, { attributes: true });
  try {
    for (const fill of [false, true, true, false]) {
      setInstalledViewportFit(fill);
      expect(document.documentElement.hasAttribute('data-inset-app-bottom')).toBe(!fill);
    }
    expect(observer.takeRecords()).toHaveLength(0);
  } finally {
    observer.disconnect();
  }
});

it('leaves the native scroll origin alone when the installed messenger viewport pans', () => {
  vi.stubGlobal('CSS', { supports: () => true });
  vi.stubGlobal('scrollY', 62);
  const viewport = new EventTarget();
  vi.stubGlobal('visualViewport', viewport);
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const stop = trackVisualViewport();
  try {
    window.dispatchEvent(new Event('scroll'));
    viewport.dispatchEvent(new Event('scroll'));
    viewport.dispatchEvent(new Event('resize'));
    expect(scrollTo).not.toHaveBeenCalled();
  } finally {
    stop();
    scrollTo.mockRestore();
  }
});
