import { expect, it } from 'vitest';

import { canShowEmoji } from './emojiSupport';

it('shows every emoji where the drawing test cannot run', () => {
  // The test environment has no canvas: the picker must not hide everything there.
  expect(canShowEmoji('😀')).toBe(true);
  expect(canShowEmoji('\u{1FAFF}')).toBe(true);
});
