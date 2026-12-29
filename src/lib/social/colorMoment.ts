import type { NostrEvent } from '@nostrify/nostrify';

/** A mood as three to six colours (kind 3367). */
export const COLOR_MOMENT = 3367;
export const MIN_COLORS = 3;
export const MAX_COLORS = 6;
export const COLOR_LAYOUTS = ['horizontal', 'vertical', 'grid', 'star', 'checkerboard', 'diagonalStripes'] as const;
export type ColorLayout = (typeof COLOR_LAYOUTS)[number];
const HEX = /^#[0-9a-f]{6}$/i;

export interface ColorMoment { colors: string[]; layout: ColorLayout; name?: string; emoji?: string }

/** Only plain hex colours pass: they go into styles. */
export function readColorMoment(event: Pick<NostrEvent, 'kind' | 'tags' | 'content'>): ColorMoment | undefined {
  if (event.kind !== COLOR_MOMENT) return;
  const tag = (name: string) => event.tags.find(([key]) => key === name)?.[1]?.trim();
  const colors = event.tags.flatMap(([name, value]) => name === 'c' && HEX.test(value ?? '') ? [value.toUpperCase()] : []).slice(0, MAX_COLORS);
  if (colors.length < MIN_COLORS) return;
  const layout = tag('layout');
  const emoji = event.content.trim();
  return {
    colors, layout: COLOR_LAYOUTS.find((id) => id === layout) ?? 'horizontal', name: tag('name')?.slice(0, 50) || undefined,
    emoji: emoji && emoji.length <= 16 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(emoji) ? emoji : undefined,
  };
}

/** The strongest different colours of a picture, light to dark. */
export function colorsOfPixels(pixels: Uint8ClampedArray, count = 5): string[] {
  const buckets = new Map<number, [number, number, number, number]>();
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] < 128) continue;
    const [red, green, blue] = [pixels[index], pixels[index + 1], pixels[index + 2]];
    const key = (red >> 5) << 6 | (green >> 5) << 3 | blue >> 5;
    const sum = buckets.get(key) ?? [0, 0, 0, 0];
    buckets.set(key, [sum[0] + red, sum[1] + green, sum[2] + blue, sum[3] + 1]);
  }
  const found = [...buckets.values()].map(([red, green, blue, n]) => ({ rgb: [red / n, green / n, blue / n], n }))
    .map((color) => ({ ...color, weight: Math.sqrt(color.n) * (30 + Math.max(...color.rgb) - Math.min(...color.rgb)) }))
    .sort((a, b) => b.weight - a.weight);
  const picked: number[][] = [];
  for (const apart of [90, 60, 30, 0]) {
    for (const { rgb } of found) {
      if (picked.length >= count) break;
      if (!picked.includes(rgb) && picked.every((other) => Math.hypot(...rgb.map((value, at) => value - other[at])) > apart)) picked.push(rgb);
    }
  }
  return picked.sort((a, b) => b[0] + b[1] + b[2] - a[0] - a[1] - a[2]).map((rgb) => `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`.toUpperCase());
}
