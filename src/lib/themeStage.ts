import { isDarkTheme, type LookTheme, sameTheme, themeColors, themeSurface } from '@/lib/social/themes';
import { loadThemeFont } from '@/lib/themeFonts';

/*
 * The look the whole app is drawn in, besides its light and dark themes. The user's own look is
 * always there; the page of someone who has one shows theirs instead for as long as it is open.
 */
let own: LookTheme | undefined;
let visited: { owner: symbol; theme: LookTheme } | undefined;
let shown: LookTheme | undefined;
const watchers = new Set<() => void>();

export const stagedTheme = (): LookTheme | undefined => shown;
export function watchStage(notify: () => void): () => void {
  watchers.add(notify);
  return () => watchers.delete(notify);
}

let applied: string[] = [];

function paint(theme: LookTheme | undefined) {
  const root = document.documentElement;
  for (const name of applied) root.style.removeProperty(name);
  applied = [];
  root.toggleAttribute('data-look', !!theme);
  root.toggleAttribute('data-backdrop', !!theme?.media);
  if (!theme) return;
  const set = (name: string, value: string) => {
    root.style.setProperty(name, value);
    applied.push(name);
  };
  for (const [name, value] of Object.entries(themeColors(theme))) set(`--${name}`, value);
  set('--look-surface', `${Math.round(themeSurface(theme) * 100)}%`);
  // The page is drawn in its usual font until the look's own has come.
  const fallback = '"Inter Variable", "Vazirmatn Variable", ui-sans-serif, system-ui, sans-serif';
  for (const [font, names] of [[theme.font, ['--font-sans', '--font-display']], [theme.titleFont, ['--font-name']]] as const) {
    if (!font) continue;
    void loadThemeFont(font).then((family) => {
      if (family && sameTheme(shown, theme)) for (const name of names) set(name, `"${family}", ${fallback}`);
    });
  }
}

function update() {
  const next = visited?.theme ?? own;
  if (sameTheme(next, shown)) return;
  shown = next;
  paint(next);
  for (const notify of watchers) notify();
}

/** The user's own look, everywhere in the app. */
export function setOwnTheme(theme: LookTheme | undefined) {
  own = theme;
  update();
}

/** Someone's look, until the returned function is called. */
export function visitTheme(theme: LookTheme): () => void {
  const owner = Symbol('visit');
  visited = { owner, theme };
  update();
  return () => {
    if (visited?.owner !== owner) return;
    visited = undefined;
    // From one profile to the next there is no blink of the usual look in between.
    queueMicrotask(update);
  };
}

export const isStagedDark = (): boolean | undefined => shown && isDarkTheme(shown);
