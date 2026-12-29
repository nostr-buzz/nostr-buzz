import type { ThemeFont } from '@/lib/social/themes';

const MAX_FONT_BYTES = 2 * 1024 * 1024;
const loading = new Map<string, Promise<string | undefined>>();

/** A font from the web under a name of its own, so it can't take the place of one of the app's. */
export function loadThemeFont({ url }: ThemeFont): Promise<string | undefined> {
  let font = loading.get(url);
  if (!font) {
    const name = `look-font-${loading.size + 1}`;
    font = fetchFont(url, name).catch(() => {
      loading.delete(url);
      return undefined;
    });
    loading.set(url, font);
  }
  return font;
}

async function fetchFont(url: string, name: string): Promise<string | undefined> {
  const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15_000) });
  if (!response.ok || Number(response.headers.get('content-length') ?? 0) > MAX_FONT_BYTES) return undefined;
  const data = await response.arrayBuffer();
  if (data.byteLength > MAX_FONT_BYTES) return undefined;
  const face = new FontFace(name, data, { weight: '100 900', display: 'swap' });
  await face.load();
  document.fonts.add(face);
  return name;
}

const fontsource = (id: string, family: string): ThemeFont => ({ family, url: `https://cdn.jsdelivr.net/fontsource/fonts/${id}:vf@latest/latin-wght-normal.woff2` });

/** Fonts to choose from in the editor, all free to use. */
export const THEME_FONTS: readonly ThemeFont[] = [
  fontsource('outfit', 'Outfit'), fontsource('nunito', 'Nunito'), fontsource('quicksand', 'Quicksand'), fontsource('comfortaa', 'Comfortaa'),
  fontsource('space-grotesk', 'Space Grotesk'), fontsource('sora', 'Sora'), fontsource('montserrat', 'Montserrat'), fontsource('raleway', 'Raleway'),
  fontsource('playfair-display', 'Playfair Display'), fontsource('lora', 'Lora'), fontsource('caveat', 'Caveat'), fontsource('dancing-script', 'Dancing Script'),
  fontsource('orbitron', 'Orbitron'), fontsource('jetbrains-mono', 'JetBrains Mono'),
];
