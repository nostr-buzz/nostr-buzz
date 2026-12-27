import type { ChatWallpaper } from '@/lib/chatWallpaper';

/** The app's main colour. Honey is the brand's own; the others are drawn in index.css (data-accent). */
export const ACCENTS = ['honey', 'orange', 'rose', 'purple', 'blue', 'teal', 'green'] as const;
export type Accent = (typeof ACCENTS)[number];

/** What each is called on screen (keys for `t`), and the colour of its swatch. */
export const ACCENT_LOOK: Record<Accent, { label: string; swatch: string }> = {
  honey: { label: 'Honey', swatch: 'hsl(43 96% 56%)' },
  orange: { label: 'Orange', swatch: 'oklch(0.77 0.16 58)' },
  rose: { label: 'Rose', swatch: 'oklch(0.77 0.13 10)' },
  purple: { label: 'Purple', swatch: 'oklch(0.77 0.13 300)' },
  blue: { label: 'Blue', swatch: 'oklch(0.77 0.12 245)' },
  teal: { label: 'Teal', swatch: 'oklch(0.77 0.11 195)' },
  green: { label: 'Green', swatch: 'oklch(0.77 0.15 150)' },
};

/** Ready looks: a colour and a chat background that go together. */
export const LOOK_PRESETS: readonly { label: string; accent: Accent; wallpaper: ChatWallpaper }[] = [
  { label: 'Classic', accent: 'honey', wallpaper: 'honeycomb' },
  { label: 'Ocean', accent: 'blue', wallpaper: 'sky' },
  { label: 'Forest', accent: 'green', wallpaper: 'mint' },
  { label: 'Blossom', accent: 'rose', wallpaper: 'rose' },
  { label: 'Twilight', accent: 'purple', wallpaper: 'dots' },
];

/** Text sizes, as a share of the browser's own. Everything measured in rem grows with it. */
export const TEXT_SIZES = ['small', 'normal', 'large', 'largest'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const TEXT_SCALE: Record<TextSize, string> = { small: '93.75%', normal: '', large: '112.5%', largest: '125%' };
