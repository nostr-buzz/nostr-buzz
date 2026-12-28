import { useEffect } from 'react';

/**
 * The colour of the phone's own bars above and below the page: the theme's background, or that of
 * a view that covers the whole screen, for as long as it does.
 */
let theme = '';
const covers: { color: string }[] = [];

function paint(): void {
  const color = covers.at(-1)?.color ?? theme;
  if (color) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
}

export function setThemeBarColor(color: string): void {
  theme = color;
  paint();
}

/** `undefined` while the view doesn't cover the screen. */
export function useBarColor(color: string | undefined): void {
  useEffect(() => {
    if (!color) return;
    const cover = { color };
    covers.push(cover);
    paint();
    return () => {
      covers.splice(covers.indexOf(cover), 1);
      paint();
    };
  }, [color]);
}
