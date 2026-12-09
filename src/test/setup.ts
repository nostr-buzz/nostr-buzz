import '@testing-library/jest-dom';
import { vi } from 'vitest';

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

// Mock ResizeObserver
global.ResizeObserver = vi.fn(class {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
});

// jsdom has no Web Animations API. A stand-in for element.animate() that ends at once.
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

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
