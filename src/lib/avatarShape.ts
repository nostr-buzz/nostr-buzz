import type { CSSProperties } from 'react';

const SIZE = 192;
const masks = new Map<string, string | undefined>();

/** One emoji, or nothing: a profile's `shape` can hold any text. */
export function readShape(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const text = value.trim();
  if (!text || text.length > 32 || !/^[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(text)) return;
  if (typeof Intl.Segmenter === 'function' && [...new Intl.Segmenter().segment(text)].length !== 1) return;
  return text;
}

/** The emoji's outline as a picture that fills its square. Undefined where it can't be drawn. */
function drawMask(shape: string): string | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `${SIZE * 0.7}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  context.fillText(shape, SIZE / 2, SIZE / 2);
  const { data } = context.getImageData(0, 0, SIZE, SIZE);
  let [left, top, right, bottom] = [SIZE, SIZE, -1, -1];
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] < 32) continue;
    const x = ((index - 3) / 4) % SIZE;
    const y = Math.floor((index - 3) / 4 / SIZE);
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const side = Math.max(right - left, bottom - top) + 1;
  if (right < 0 || side < SIZE / 4) return;
  const trimmed = document.createElement('canvas');
  trimmed.width = trimmed.height = SIZE;
  const target = trimmed.getContext('2d');
  if (!target) return;
  const scale = SIZE / side;
  const [width, height] = [(right - left + 1) * scale, (bottom - top + 1) * scale];
  target.drawImage(canvas, left, top, right - left + 1, bottom - top + 1, (SIZE - width) / 2, (SIZE - height) / 2, width, height);
  return trimmed.toDataURL('image/png');
}

/** Cuts a picture to an emoji's outline. Undefined: the usual circle. */
export function shapeStyle(value: unknown): CSSProperties | undefined {
  const shape = readShape(value);
  if (!shape) return;
  if (!masks.has(shape)) {
    try { masks.set(shape, drawMask(shape)); } catch { masks.set(shape, undefined); }
  }
  const mask = masks.get(shape);
  return mask ? { maskImage: `url("${mask}")`, maskSize: '100% 100%', maskRepeat: 'no-repeat', borderRadius: 0 } : undefined;
}
