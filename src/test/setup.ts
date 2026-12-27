import '@testing-library/jest-dom';
import { configure } from '@testing-library/react';
import { vi } from 'vitest';
import { MotionGlobalConfig } from 'motion/react';

// Our runners (deploy/runners/) are slower than a developer's computer.
if (process.env.CI) configure({ asyncUtilTimeout: 10_000 });

// A test file that asks for the node environment (a real socket, say) has no page to prepare.
if (typeof window !== 'undefined') {
  // Mock window.matchMedia
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(), // deprecated
      removeListener: vi.fn(), // deprecated
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  // Mock window.scrollTo
  Object.defineProperty(window, 'scrollTo', {
    writable: true,
    value: vi.fn(),
  });

  // Mock IntersectionObserver
  global.IntersectionObserver = vi.fn(class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
    takeRecords = vi.fn(() => []);
    root = null;
    rootMargin = '';
    scrollMargin = '';
    thresholds = [];
  });

  // jsdom lays nothing out: lists that keep their highlighted option in view have nothing to scroll.
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = function scrollIntoView() {};

  // Mock ResizeObserver
  global.ResizeObserver = vi.fn(class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  });

  // jsdom has no Web Animations API; the animated menus and dialogs call element.animate().
  // A stand-in that ends at once lets them open and close in tests.
  if (!Element.prototype.animate) {
    Element.prototype.animate = function animate(this: HTMLElement, keyframes: Keyframe[] | PropertyIndexedKeyframes | null) {
      // Land on the last keyframe at once, as a finished animation with fill would.
      const end: Record<string, unknown> = Array.isArray(keyframes) ? { ...keyframes.at(-1) }
        : Object.fromEntries(Object.entries(keyframes ?? {}).map(([name, value]) => [name, Array.isArray(value) ? value.at(-1) : value]));
      for (const [name, value] of Object.entries(end)) {
        if (name !== 'offset' && name !== 'easing' && name !== 'composite' && (typeof value === 'string' || typeof value === 'number')) {
          this.style.setProperty(name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase()), String(value));
        }
      }
      const animation = {
        finished: Promise.resolve(),
        playState: 'finished',
        currentTime: 0,
        effect: null,
        cancel: () => undefined,
        finish: () => undefined,
        play: () => undefined,
        pause: () => undefined,
        reverse: () => undefined,
        commitStyles: () => undefined,
        persist: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        onfinish: null,
        oncancel: null,
      };
      return animation as unknown as Animation;
    };
  }

  // Animations do not advance in jsdom, which would leave menus at their starting opacity.
  // Jump every motion animation straight to its end state.
  MotionGlobalConfig.skipAnimations = true;

  if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
}
