import { t } from '@/lib/i18n';

/**
 * Edits made to a photo or video before it is sent: crop, turn, drawing and words. Places and
 * sizes are fractions of the whole picture, so what is drawn on a small screen lands on the same
 * spot in the full-size file.
 */
export interface Point { x: number; y: number }
export interface Box extends Point { width: number; height: number }
export interface Stroke { color: string; size: number; points: Point[] }
export interface Caption extends Point { id: string; text: string; color: string; size: number }
export interface Edits {
  /** Quarter turns clockwise. */
  turns: number;
  crop: Box;
  strokes: Stroke[];
  captions: Caption[];
}

export const WHOLE: Box = { x: 0, y: 0, width: 1, height: 1 };
export const NO_EDITS: Edits = { turns: 0, crop: WHOLE, strokes: [], captions: [] };
/** Longest side of an edited photo, the same as for any photo sent. */
const MAX_EDGE = 2560;
const FONT = '700 {size}px "Inter Variable", "Vazirmatn Variable", sans-serif';

const turnPoint = <T extends Point>(point: T): T => ({ ...point, x: 1 - point.y, y: point.x });

/** A quarter turn clockwise, with everything on the picture going along. */
export function turned(edits: Edits): Edits {
  const { x, y, width, height } = edits.crop;
  return {
    turns: (edits.turns + 1) % 4,
    crop: { x: 1 - y - height, y: x, width: height, height: width },
    strokes: edits.strokes.map(stroke => ({ ...stroke, points: stroke.points.map(turnPoint) })),
    captions: edits.captions.map(turnPoint),
  };
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d');
  if (!context) throw new Error(t("This browser can't edit images."));
  context.imageSmoothingQuality = 'high';
  return context;
}

/** The photo as it is worked on: upright, and no larger than it will be sent. */
export async function loadPicture(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    context2d(canvas).drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    bitmap.close();
  }
}

export function turnedPicture(source: HTMLCanvasElement, turns: number): HTMLCanvasElement {
  if (!turns) return source;
  const canvas = document.createElement('canvas');
  const side = turns % 2 === 1;
  canvas.width = side ? source.height : source.width;
  canvas.height = side ? source.width : source.height;
  const context = context2d(canvas);
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((turns * Math.PI) / 2);
  context.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

const fontFor = (size: number) => FONT.replace('{size}', String(Math.max(1, Math.round(size))));

/** Drawing and words, on a picture `width` by `height` whose corner is at the context's origin. */
export function drawMarks(context: CanvasRenderingContext2D, { strokes, captions }: Pick<Edits, 'strokes' | 'captions'>, width: number, height: number): void {
  const unit = Math.min(width, height);
  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const { color, size, points } of strokes) {
    if (!points.length) continue;
    context.strokeStyle = color;
    context.lineWidth = size * unit;
    context.beginPath();
    context.moveTo(points[0].x * width, points[0].y * height);
    // Curves through the middles of the segments: a quick finger still leaves a round line.
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1];
      const to = points[i];
      context.quadraticCurveTo(from.x * width, from.y * height, ((from.x + to.x) / 2) * width, ((from.y + to.y) / 2) * height);
    }
    const last = points[points.length - 1];
    context.lineTo(last.x * width, last.y * height);
    context.stroke();
  }
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const { text, color, size, x, y } of captions) {
    if (!text.trim()) continue;
    context.font = fontFor(size * unit);
    context.direction = /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufefc]/u.test(text) ? 'rtl' : 'ltr';
    context.lineWidth = Math.max(1, size * unit * 0.14);
    context.strokeStyle = color === '#111111' ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.6)';
    context.strokeText(text, x * width, y * height);
    context.fillStyle = color;
    context.fillText(text, x * width, y * height);
  }
  context.restore();
}

/** The words under a point, the topmost first. */
export function captionAt(context: CanvasRenderingContext2D, captions: Caption[], point: Point, width: number, height: number): Caption | undefined {
  const unit = Math.min(width, height);
  context.save();
  const hit = [...captions].reverse().find(({ text, size, x, y }) => {
    context.font = fontFor(size * unit);
    // At least a finger's width to grab.
    const halfWidth = Math.max(22, context.measureText(text).width / 2 + 8);
    const halfHeight = Math.max(22, (size * unit) / 2 + 8);
    return Math.abs(point.x - x) * width <= halfWidth && Math.abs(point.y - y) * height <= halfHeight;
  });
  context.restore();
  return hit;
}

/** The edited photo as a new file. */
export async function renderPhoto(file: File, source: HTMLCanvasElement, edits: Edits): Promise<File> {
  const base = turnedPicture(source, edits.turns);
  const { crop } = edits;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(crop.width * base.width));
  canvas.height = Math.max(1, Math.round(crop.height * base.height));
  const context = context2d(canvas);
  context.translate(-Math.round(crop.x * base.width), -Math.round(crop.y * base.height));
  context.drawImage(base, 0, 0);
  drawMarks(context, edits, base.width, base.height);
  // PNG keeps see-through parts and sharp screenshots; photos go out as JPEG.
  const type = /^image\/(?:png|webp)$/.test(file.type) ? 'image/png' : 'image/jpeg';
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.92));
  if (!blob) throw new Error(t("Couldn't prepare the image."));
  const name = file.name.replace(/\.[^./\\]+$/, '') || 'photo';
  return new File([blob], name + (type === 'image/png' ? '.png' : '.jpg'), { type, lastModified: Date.now() });
}

/** Drawing and words alone, see-through elsewhere, to lay over every frame of a cropped video. */
export function marksLayer(edits: Edits, width: number, height: number): HTMLCanvasElement | undefined {
  if (!edits.strokes.length && !edits.captions.some(caption => caption.text.trim())) return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = context2d(canvas);
  const fullWidth = width / edits.crop.width;
  const fullHeight = height / edits.crop.height;
  context.translate(-edits.crop.x * fullWidth, -edits.crop.y * fullHeight);
  drawMarks(context, edits, fullWidth, fullHeight);
  return canvas;
}
