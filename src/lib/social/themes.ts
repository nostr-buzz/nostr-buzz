import type { NostrEvent } from '@nostrify/nostrify';

import { sanitizeUrl } from '@/lib/sanitize';

/** The look someone wears on their profile: one per person (NIP.md, "Themes"). */
export const PROFILE_THEME = 16767;
/** A look someone made for others to use. */
export const THEME_DEFINITION = 36767;

export interface ThemeFont { family: string; url: string }

export interface ThemeMedia {
  url: string;
  /** One picture over the whole page, or a small one repeated. */
  mode: 'cover' | 'tile';
  type: string;
  blurhash?: string;
  dim?: string;
  /** How much of the page's colour covers the picture behind text, 0 to 1. */
  surface?: number;
}

export interface LookTheme {
  title?: string;
  background: string;
  text: string;
  primary: string;
  /** All text. */
  font?: ThemeFont;
  /** The name on the profile. */
  titleFont?: ThemeFont;
  media?: ThemeMedia;
  /** Who made it, when someone else did. */
  credit?: { pubkey: string; address?: string };
}

const HEX = /^#[0-9a-f]{6}$/i;
const PUBKEY = /^[0-9a-f]{64}$/;
/** Only plain names: a font's name ends up in a style. */
const FAMILY = /^[\p{L}\p{N} _-]{1,60}$/u;

function readFont(tag: string[] | undefined): ThemeFont | undefined {
  const url = sanitizeUrl(tag?.[2]);
  const family = tag?.[1]?.trim() ?? '';
  return url && FAMILY.test(family) ? { family, url } : undefined;
}

function readMedia(tag: string[] | undefined): ThemeMedia | undefined {
  if (!tag) return undefined;
  const parts = new Map(tag.slice(1).map((entry) => {
    const space = entry.indexOf(' ');
    return [entry.slice(0, space), entry.slice(space + 1).trim()] as const;
  }));
  const url = sanitizeUrl(parts.get('url'));
  const type = parts.get('m') ?? '';
  if (!url || !/^(?:image|video)\/[\w.+-]+$/.test(type)) return undefined;
  const surface = Number.parseFloat(parts.get('surface') ?? '');
  return {
    url, type, mode: parts.get('mode') === 'tile' ? 'tile' : 'cover',
    blurhash: parts.get('blurhash'), dim: parts.get('dim'),
    surface: surface >= 0 && surface <= 1 ? surface : undefined,
  };
}

/** A look from an event's tags. Undefined unless it has its three colours. */
export function readTheme(tags: readonly string[][]): LookTheme | undefined {
  const color = (role: string) => tags.find(([name, value, marker]) => name === 'c' && marker === role && HEX.test(value ?? ''))?.[1].toLowerCase();
  const background = color('background');
  const text = color('text');
  const primary = color('primary');
  if (!background || !text || !primary) return undefined;
  const fonts = tags.filter(([name]) => name === 'f');
  const creator = tags.find(([name, value]) => name === 'p' && PUBKEY.test(value ?? ''))?.[1];
  const address = tags.find(([name, value]) => name === 'a' && value?.startsWith(`${THEME_DEFINITION}:`))?.[1];
  const maker = creator ?? address?.split(':')[1];
  return {
    background, text, primary,
    title: tags.find(([name]) => name === 'title')?.[1]?.trim().slice(0, 80) || undefined,
    font: readFont(fonts.find(([, , , role]) => role === undefined || role === 'body')),
    titleFont: readFont(fonts.find(([, , , role]) => role === 'title')),
    media: readMedia(tags.find(([name]) => name === 'bg')),
    credit: maker && PUBKEY.test(maker) ? { pubkey: maker, address } : undefined,
  };
}

/** The tags a look is kept in. The body font goes first: older apps read only the first one. */
export function themeTags(theme: LookTheme): string[][] {
  const { media } = theme;
  return [
    ['c', theme.background, 'background'], ['c', theme.text, 'text'], ['c', theme.primary, 'primary'],
    ...(theme.font ? [['f', theme.font.family, theme.font.url, 'body']] : []),
    ...(theme.titleFont ? [['f', theme.titleFont.family, theme.titleFont.url, 'title']] : []),
    ...(media ? [['bg', `url ${media.url}`, `mode ${media.mode}`, `m ${media.type}`,
      ...(media.dim ? [`dim ${media.dim}`] : []), ...(media.blurhash ? [`blurhash ${media.blurhash}`] : []),
      ...(media.surface !== undefined ? [`surface ${media.surface}`] : [])]] : []),
    ...(theme.title ? [['title', theme.title]] : []),
  ];
}

/** The same look, whoever made it. */
export const sameTheme = (a: LookTheme | undefined, b: LookTheme | undefined): boolean =>
  a === b || (!!a && !!b && JSON.stringify(themeTags({ ...a, title: undefined })) === JSON.stringify(themeTags({ ...b, title: undefined })));

/** A published look, with its maker credited to whoever wears it. */
export function wornTheme(event: NostrEvent): LookTheme | undefined {
  const theme = readTheme(event.tags);
  if (!theme || theme.credit) return theme;
  const d = event.tags.find(([name]) => name === 'd')?.[1];
  return { ...theme, credit: { pubkey: event.pubkey, address: event.kind === THEME_DEFINITION && d ? `${THEME_DEFINITION}:${event.pubkey}:${d}` : undefined } };
}

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Rgb;
const hex = (color: Rgb): string => `#${color.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;

/** `share` of `b` in `a`. */
export function mix(a: string, b: string, share: number): string {
  const [from, to] = [rgb(a), rgb(b)];
  return hex(from.map((part, index) => part + (to[index] - part) * share) as Rgb);
}

function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((part) => {
    const value = part / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const INK = '#17120c';
const PAPER = '#ffffff';
/** Black or white, whichever reads better on `color`. */
export const readableOn = (color: string): string => contrast(color, INK) >= contrast(color, PAPER) ? INK : PAPER;

/** `color`, moved toward black or white only as far as it must to read on all of `surfaces`. */
export function legible(color: string, surfaces: readonly string[], ratio: number): string {
  const worst = (candidate: string) => Math.min(...surfaces.map((surface) => contrast(candidate, surface)));
  const goal = worst('#000000') >= worst('#ffffff') ? '#000000' : '#ffffff';
  for (let step = 0; step < 20; step++) {
    const candidate = mix(color, goal, step / 20);
    if (worst(candidate) >= ratio) return candidate;
  }
  return goal;
}

export const isDarkTheme = (theme: Pick<LookTheme, 'background'>): boolean => luminance(theme.background) < 0.18;

/** How much colour covers the picture behind text. People ask for less than can be read. */
export const themeSurface = (theme: LookTheme): number => theme.media ? Math.max(theme.media.surface ?? 0.86, 0.8) : 1;

/** Every colour of the app, from the look's three. Text always stays readable, whatever was chosen. */
export function themeColors(theme: LookTheme): Record<string, string> {
  const { background: page, primary } = theme;
  const dark = isDarkTheme(theme);
  const card = dark ? mix(page, PAPER, 0.045) : mix(page, PAPER, 0.5);
  const popover = dark ? mix(page, PAPER, 0.08) : mix(page, PAPER, 0.72);
  const muted = mix(page, theme.text, 0.09);
  const accent = mix(card, primary, dark ? 0.2 : 0.16);
  const surfaces = [page, card, popover, muted];
  const text = legible(theme.text, [...surfaces, accent], 7);
  const quiet = legible(mix(text, page, 0.34), surfaces, 4.6);
  const link = legible(primary, [...surfaces, accent], 4.6);
  const onPrimary = readableOn(primary);
  const own = mix(card, primary, dark ? 0.34 : 0.28);
  return {
    background: page, foreground: text, card, 'card-foreground': text, popover, 'popover-foreground': text,
    primary, 'primary-foreground': onPrimary, secondary: muted, 'secondary-foreground': text, muted, 'muted-foreground': quiet,
    accent, 'accent-foreground': text, border: mix(page, text, dark ? 0.2 : 0.16), input: mix(page, text, 0.24), ring: legible(primary, surfaces, 3),
    sidebar: page, 'sidebar-foreground': text, 'sidebar-primary': primary, 'sidebar-primary-foreground': onPrimary,
    'sidebar-accent': accent, 'sidebar-accent-foreground': text, 'sidebar-border': mix(page, text, 0.16), 'sidebar-ring': primary,
    chat: page, 'bubble-in': card, 'bubble-in-foreground': text, 'bubble-out': own, 'bubble-out-foreground': legible(text, [own], 7), 'bubble-meta': legible(quiet, [own, card], 4.6),
    honey: primary, 'honey-foreground': onPrimary, 'chart-1': primary,
    // Brand details drawn in amber follow, so nothing yellow is left behind.
    'color-amber-50': mix(card, primary, 0.08), 'color-amber-100': mix(card, primary, 0.16), 'color-amber-200': mix(card, primary, 0.32),
    'color-amber-300': dark ? link : mix(card, primary, 0.6), 'color-amber-400': dark ? link : primary, 'color-amber-500': primary,
    'color-amber-600': link, 'color-amber-700': link, 'color-amber-800': link, 'color-amber-900': dark ? mix(card, primary, 0.3) : link,
    'color-amber-950': readableOn(dark ? link : primary),
  };
}
