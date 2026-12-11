import type { FaceFilter } from '../videoEffects';
import type { FacePose } from './renderer';

/**
 * Face stickers: emoji placed in face units (the distance between the eyes) from the midpoint
 * between the eyes, x along the eyes and y down the face, so they turn and scale with the head.
 */
interface Sprite {
  emoji: string;
  x: number;
  y: number;
  size: number;
  /** Measured from the nose tip instead of the eyes. */
  nose?: boolean;
  /** Beats like a heart, from this phase. */
  pulse?: number;
  /** Twinkles, from this phase. */
  twinkle?: number;
}

const FLOWERS = ['🌸', '🌼', '🌺'];

const SPRITES: Record<Exclude<FaceFilter, 'none'>, Sprite[]> = {
  shades: [{ emoji: '🕶️', x: 0, y: 0.1, size: 2.5 }],
  crown: [{ emoji: '👑', x: 0, y: -2.05, size: 1.7 }],
  // A ring of flowers over the forehead, from ear to ear.
  flowers: Array.from({ length: 7 }, (_, i) => {
    const angle = (i - 3) * 0.42;
    return { emoji: FLOWERS[i % FLOWERS.length], x: Math.sin(angle) * 1.5, y: -0.9 - Math.cos(angle) * 1.05, size: i % 2 ? 0.62 : 0.74 };
  }),
  hearts: [{ emoji: '❤️', x: -0.5, y: 0.02, size: 0.9, pulse: 0 }, { emoji: '❤️', x: 0.5, y: 0.02, size: 0.9, pulse: 0 }],
  hat: [{ emoji: '🎩', x: 0, y: -2.2, size: 2 }],
  sparkles: [
    { emoji: '✨', x: -1.8, y: -1.3, size: 0.75, twinkle: 0 },
    { emoji: '✨', x: 1.85, y: -0.95, size: 0.6, twinkle: 1.3 },
    { emoji: '✨', x: -1.65, y: 0.95, size: 0.55, twinkle: 2.1 },
    { emoji: '✨', x: 1.6, y: 1.25, size: 0.7, twinkle: 0.7 },
    { emoji: '✨', x: 0.25, y: -2.25, size: 0.55, twinkle: 2.8 },
  ],
  clown: [{ emoji: '🔴', x: 0, y: 0.02, size: 0.62, nose: true }],
};

const CELL = 256;
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Twemoji Mozilla", sans-serif';

export interface Atlas {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  /** Each emoji's cell, left to right. */
  cells: Map<string, number>;
}

/** The emoji a filter uses, drawn once in a row of square cells for the GPU. */
export function buildAtlas(filter: FaceFilter): Atlas | undefined {
  if (filter === 'none') return undefined;
  const emojis = [...new Set(SPRITES[filter].map(sprite => sprite.emoji))];
  const width = CELL * emojis.length;
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, CELL) : Object.assign(document.createElement('canvas'), { width, height: CELL });
  const context = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) return undefined;
  context.textAlign = 'left';
  context.textBaseline = 'alphabetic';
  emojis.forEach((emoji, cell) => {
    // Measure at one size, then fit the drawn shape (not the font's box) to the cell, centered.
    let size = 200;
    context.font = `${size}px ${EMOJI_FONT}`;
    let box = context.measureText(emoji);
    const extent = Math.max(box.actualBoundingBoxLeft + box.actualBoundingBoxRight, box.actualBoundingBoxAscent + box.actualBoundingBoxDescent, 1);
    size = Math.floor(size * (CELL - 24) / extent);
    context.font = `${size}px ${EMOJI_FONT}`;
    box = context.measureText(emoji);
    const x = cell * CELL + CELL / 2 - (box.actualBoundingBoxRight - box.actualBoundingBoxLeft) / 2;
    const y = CELL / 2 + (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2;
    context.fillText(emoji, x, y);
  });
  return { canvas, cells: new Map(emojis.map((emoji, cell) => [emoji, cell])) };
}

/** The filter's stickers on this face as triangles: (x, y, u, v, alpha) per vertex, 6 vertices each. */
export function placeSprites(filter: FaceFilter, face: FacePose, seconds: number, atlas: Atlas): Float32Array {
  if (filter === 'none') return new Float32Array();
  const sprites = SPRITES[filter];
  const out = new Float32Array(sprites.length * 30);
  const cos = Math.cos(face.angle);
  const sin = Math.sin(face.angle);
  const cellWidth = 1 / atlas.cells.size;
  sprites.forEach((sprite, i) => {
    const fx = sprite.nose ? face.nose.x + sprite.x : sprite.x;
    const fy = sprite.nose ? face.nose.y + sprite.y : sprite.y;
    const cx = face.x + (fx * cos - fy * sin) * face.scale;
    const cy = face.y + (fx * sin + fy * cos) * face.scale;
    let size = sprite.size * face.scale;
    let alpha = face.opacity;
    if (sprite.pulse !== undefined) size *= 1 + 0.08 * Math.sin(seconds * 6 + sprite.pulse);
    if (sprite.twinkle !== undefined) {
      const glow = 0.5 + 0.5 * Math.sin(seconds * 3 + sprite.twinkle);
      size *= 0.7 + 0.4 * glow;
      alpha *= 0.55 + 0.45 * glow;
    }
    const half = size / 2;
    const u0 = (atlas.cells.get(sprite.emoji) ?? 0) * cellWidth;
    const u1 = u0 + cellWidth;
    const corner = (dx: number, dy: number, u: number, v: number, at: number) => {
      out.set([cx + dx * cos - dy * sin, cy + dx * sin + dy * cos, u, v, alpha], at);
    };
    const at = i * 30;
    corner(-half, -half, u0, 0, at);
    corner(half, -half, u1, 0, at + 5);
    corner(-half, half, u0, 1, at + 10);
    corner(-half, half, u0, 1, at + 15);
    corner(half, -half, u1, 0, at + 20);
    corner(half, half, u1, 1, at + 25);
  });
  return out;
}
