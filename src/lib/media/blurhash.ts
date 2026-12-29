import { decode, encode, isBlurhashValid } from 'blurhash';

/**
 * Blurred previews (the `blurhash` field of NIP-92 and NIP-94): a few letters in the post that
 * draw a soft version of its picture before the picture itself arrives.
 */
const hashes = new Map<string, string>();
const MAX_HASHES = 3000;
/** Pixels drawn per side; the box stretches them, which is all the blur it needs. */
const DRAWN = 32;
/** Pixels read per side to make one: more would not change the result. */
const READ = 64;

/** Keeps a picture's preview as its post gives it. Anything that is not a real one is ignored. */
export function rememberBlurhash(url: string | undefined, hash: string | undefined): void {
  if (!url || !hash || hash.length > 200 || hashes.has(url) || !isBlurhashValid(hash).result) return;
  hashes.set(url, hash);
  if (hashes.size > MAX_HASHES) hashes.delete(hashes.keys().next().value!);
}

export const knownBlurhash = (url: string | undefined): string | undefined => (url ? hashes.get(url) : undefined);

export function drawBlurhash(canvas: HTMLCanvasElement, hash: string): void {
  try {
    canvas.width = canvas.height = DRAWN;
    const context = canvas.getContext('2d');
    if (!context) return;
    const image = context.createImageData(DRAWN, DRAWN);
    image.data.set(decode(hash, DRAWN, DRAWN));
    context.putImageData(image, 0, 0);
  } catch {
    // The plain grey box stays.
  }
}

/** The blurred preview of a photo on this device, or undefined when it can't be read. */
export async function makeBlurhash(file: Blob | undefined): Promise<string | undefined> {
  if (!file?.type.startsWith('image/') || typeof createImageBitmap === 'undefined' || typeof document === 'undefined') return undefined;
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, READ / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return undefined;
      context.drawImage(bitmap, 0, 0, width, height);
      // More detail along the longer side.
      const [x, y] = width > height * 1.2 ? [4, 3] : height > width * 1.2 ? [3, 4] : [4, 4];
      return encode(context.getImageData(0, 0, width, height).data, width, height, x, y);
    } finally {
      bitmap.close();
    }
  } catch {
    return undefined;
  }
}
