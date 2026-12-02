/**
 * Can this device draw an emoji? Newer emoji are missing from older phones' fonts and show
 * up as an empty box, or as two separate pictures where one was meant. The picker leaves
 * those out, so nobody picks something they cannot see.
 *
 * The test draws the emoji in plain red. A real emoji comes from a colour font and ignores
 * the red; a missing one falls back to an ordinary glyph (a box, or letters), which is drawn
 * in exactly that red. A joined emoji that the font cannot join is wider than one emoji.
 */

const SIZE = 16;
const cache = new Map<string, boolean>();
let context: CanvasRenderingContext2D | null | undefined;
let single = 0;

function test(glyph: string, ctx: CanvasRenderingContext2D): boolean {
  // A sequence the font could not join is laid out as its parts, side by side.
  if (single > 0 && ctx.measureText(glyph).width > single * 1.4) return false;
  ctx.clearRect(0, 0, SIZE * 4, SIZE * 2);
  ctx.fillText(glyph, 0, 2);
  const { data } = ctx.getImageData(0, 0, SIZE * 2, SIZE * 2);
  for (let i = 0; i < data.length; i += 4) {
    // Any visible pixel that is not the plain red fill came from a colour glyph.
    if (data[i + 3] > 40 && (data[i] < 200 || data[i + 1] > 40 || data[i + 2] > 40)) return true;
  }
  return false;
}

/** The drawing surface, or null where the test cannot run (then everything is shown, as before). */
function prepare(): CanvasRenderingContext2D | null {
  if (context !== undefined) return context;
  context = null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE * 4;
    canvas.height = SIZE * 2;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.font = `${SIZE}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#ff0000';
      single = ctx.measureText('😀').width;
      // If a plain smiley does not pass, the test does not work on this device: do not use it.
      if (test('😀', ctx)) context = ctx;
    }
  } catch {
    context = null;
  }
  return context;
}

export function canShowEmoji(glyph: string): boolean {
  const known = cache.get(glyph);
  if (known !== undefined) return known;
  const ctx = prepare();
  if (!ctx) return true;
  let supported: boolean;
  try {
    supported = test(glyph, ctx);
  } catch {
    supported = true;
  }
  cache.set(glyph, supported);
  return supported;
}
