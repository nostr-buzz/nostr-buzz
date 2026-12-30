import type { LookTheme } from '@/lib/social/themes';
import { THEME_FONTS } from '@/lib/themeFonts';

/** Our own pictures come with the app; other apps load them from the site. */
const PICTURES = 'https://nostr.buzz/themes/';
const font = (family: string) => THEME_FONTS.find((item) => item.family === family);
const picture = (name: string, surface?: number) => ({ url: `${PICTURES}${name}.webp`, mode: 'cover' as const, type: 'image/webp', dim: '1920x1200', surface });

/** Where to load a look's picture from on this device: one of ours needs no network. */
export const ownPicture = (url: string): string | undefined => url.startsWith(PICTURES) && /^[a-z]+\.webp$/.test(url.slice(PICTURES.length)) ? `/themes/${url.slice(PICTURES.length)}` : undefined;
export const ownPictureSmall = (url: string): string | undefined => ownPicture(url)?.replace('.webp', '-small.webp');

type Preset = LookTheme & { title: string };

/** The app's own look, by day and by night: its bee over its comb. */
export const BRAND_PRESETS: readonly Preset[] = [
  { title: 'Nostr Buzz', background: '#fff9e8', text: '#2a1c08', primary: '#fbb924', media: picture('buzz', 0.88) },
  { title: 'Nostr Buzz night', background: '#15100a', text: '#fdf4e0', primary: '#ffbe2e', media: picture('buzznight', 0.86) },
];

/** Looks that come with the app. Titles are keys for `t`. */
export const THEME_PRESETS: readonly Preset[] = [
  ...BRAND_PRESETS,
  { title: 'Night hive', background: '#17120b', text: '#fbf3e2', primary: '#fbb924', media: picture('hive') },
  { title: 'Cosmos', background: '#1a1036', text: '#f3ecff', primary: '#f3a9d8', font: font('Outfit'), media: picture('cosmos') },
  { title: 'Aurora', background: '#0a1f2e', text: '#e2f7f1', primary: '#4fe0a6', font: font('Sora'), media: picture('aurora') },
  { title: 'Neon city', background: '#150a2c', text: '#f7eaff', primary: '#ff4fa3', font: font('Space Grotesk'), titleFont: font('Orbitron'), media: picture('neon') },
  { title: 'Ocean', background: '#e6f6fa', text: '#0f2f40', primary: '#1f7eab', font: font('Nunito'), media: picture('ocean') },
  { title: 'Dunes', background: '#fdf0dc', text: '#40210f', primary: '#c04e1a', font: font('Lora'), media: picture('dunes') },
  { title: 'Forest', background: '#eef6ea', text: '#17301f', primary: '#26774a', font: font('Quicksand'), media: picture('forest') },
  { title: 'Blossom', background: '#fff0f5', text: '#4a1730', primary: '#e8548a', font: font('Quicksand'), titleFont: font('Dancing Script'), media: picture('blossom') },
  { title: 'Party', background: '#fffaf0', text: '#2b1f4a', primary: '#9b5de5', font: font('Comfortaa'), media: picture('party') },
  { title: 'Terminal', background: '#0b0f0c', text: '#c9f7d3', primary: '#37e66b', font: font('JetBrains Mono') },
];
