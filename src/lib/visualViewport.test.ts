import { afterEach, expect, it, vi } from 'vitest';

import { missingViewportStrip } from './visualViewport';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36';

function device(userAgent: string, screenHeight: number, innerHeight: number, portrait = true) {
  vi.stubGlobal('navigator', { userAgent, platform: '', maxTouchPoints: 5 });
  vi.stubGlobal('screen', { height: screenHeight });
  vi.stubGlobal('innerHeight', innerHeight);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('portrait') ? portrait : false }));
}

afterEach(() => vi.unstubAllGlobals());

it('never reports a missing strip on Android, where the gap is the system bars', () => {
  device(ANDROID, 915, 839);
  expect(missingViewportStrip(true)).toBe(0);
});

it('reports the strip an installed iPhone app cannot paint', () => {
  device(IPHONE, 844, 785);
  expect(missingViewportStrip(true)).toBe(59);
});

it('ignores a gap too large to be that strip, a browser tab and landscape', () => {
  device(IPHONE, 844, 664);
  expect(missingViewportStrip(true)).toBe(0);
  device(IPHONE, 844, 785);
  expect(missingViewportStrip(false)).toBe(0);
  device(IPHONE, 844, 785, false);
  expect(missingViewportStrip(true)).toBe(0);
});
