import { afterEach, expect, it, vi } from 'vitest';

import { setInstalledViewportFit } from './visualViewport';

afterEach(() => {
  document.querySelector('meta[name="viewport"]')?.remove();
  vi.unstubAllGlobals();
});

it('toggles the installed app’s viewport fit and preserves its scale and keyboard behavior', () => {
  const meta = document.createElement('meta');
  meta.name = 'viewport';
  meta.content = 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content';
  document.head.append(meta);

  setInstalledViewportFit(false);
  expect(meta.content.split(', ')).toEqual([
    'width=device-width', 'initial-scale=1', 'interactive-widget=resizes-content', 'viewport-fit=contain',
  ]);
  setInstalledViewportFit(true);
  expect(meta.content).toContain('viewport-fit=cover');
  expect(meta.content).not.toContain('viewport-fit=contain');
});

it('does not rewrite the viewport on a repeat application or when iOS reports a new height', () => {
  const meta = document.createElement('meta');
  meta.name = 'viewport';
  meta.content = 'width=device-width, viewport-fit=cover';
  document.head.append(meta);
  const observer = new MutationObserver(() => {});
  observer.observe(meta, { attributes: true });
  try {
    for (const height of [785, 844, 843, 785]) {
      vi.stubGlobal('innerHeight', height);
      setInstalledViewportFit(true);
    }
    expect(observer.takeRecords()).toHaveLength(0);
  } finally {
    observer.disconnect();
  }
});
