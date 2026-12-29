import { useEffect, useState } from 'react';

import { hueOf } from '@/lib/media/hue';
import { useBlobUrl } from '@/hooks/useBlobUrl';

interface Tint {
  /** A deep colour to stand behind white text. */
  ground: string;
  /** A light one for what is switched on, readable on `ground`. */
  accent: string;
  /** The cover made tiny, to be spread out as light. */
  light?: string;
}

const SIDE = 20;
const made = new Map<string, Tint>();
const tones = (hue: number, strength = 1): Tint => ({ ground: `oklch(0.24 ${0.055 * strength} ${hue})`, accent: `oklch(0.86 ${0.13 * strength} ${hue})` });

/** The hue most of the vivid parts share, as an angle in the colour space `oklch()` uses. */
function read(image: HTMLImageElement): Tint {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return tones(80);
  context.drawImage(image, 0, 0, SIDE, SIDE);
  const { data } = context.getImageData(0, 0, SIDE, SIDE);
  let a = 0;
  let b = 0;
  let vivid = 0;
  const linear = (value: number) => (value <= 10 ? value / 3294.6 : ((value / 255 + 0.055) / 1.055) ** 2.4);
  for (let at = 0; at < data.length; at += 4) {
    const [red, green, blue] = [linear(data[at]), linear(data[at + 1]), linear(data[at + 2])];
    const l = Math.cbrt(0.4122 * red + 0.5363 * green + 0.0515 * blue);
    const m = Math.cbrt(0.2119 * red + 0.6807 * green + 0.1074 * blue);
    const s = Math.cbrt(0.0883 * red + 0.2817 * green + 0.63 * blue);
    const x = 1.978 * l - 2.4286 * m + 0.4506 * s;
    const y = 0.0259 * l + 0.7828 * m - 0.8087 * s;
    // Strong colours count for more than the greys around them.
    const weight = Math.hypot(x, y);
    a += x * weight;
    b += y * weight;
    vivid += weight;
  }
  const count = SIDE * SIDE;
  const hue = Math.round(((Math.atan2(b, a) * 180) / Math.PI + 360) % 360);
  // A black and white cover stays without colour.
  return { ...tones(hue, Math.min(1, vivid / count / 0.05)), light: canvas.toDataURL('image/png') };
}

/** Colours for a song's screen, taken from its cover, or steady ones of its own. */
export function useCoverTint(image: string | undefined, seed: string): Tint {
  const local = image?.startsWith('blob:');
  const loaded = useBlobUrl(local ? undefined : image, 'avatar').src;
  const src = local ? image : loaded;
  const [found, setFound] = useState<{ image: string; tint: Tint }>();
  useEffect(() => {
    if (!src || !image || made.has(image)) return;
    let active = true;
    const picture = new Image();
    picture.src = src;
    picture.decode().then(() => {
      const tint = read(picture);
      made.set(image, tint);
      if (made.size > 50) made.delete(made.keys().next().value ?? '');
      if (active) setFound({ image, tint });
    }, () => undefined);
    return () => { active = false; };
  }, [src, image]);
  return (image && (made.get(image) ?? (found?.image === image ? found.tint : undefined))) || tones(hueOf(seed));
}
