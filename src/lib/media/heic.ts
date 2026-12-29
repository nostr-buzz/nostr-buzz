/**
 * iPhone photos (HEIC) in browsers that can't open them. The decoder is about 2 MB, so it loads
 * only when such a photo is picked, and the photo never leaves the device for it.
 */
const TIMEOUT_MS = 60_000;

/** By name too: many systems hand over a HEIC file without saying what it is. */
export const isHeic = (file: Pick<File, 'type' | 'name'>): boolean =>
  /^image\/hei[cf]$/i.test(file.type) || (!file.type && /\.hei[cf]$/i.test(file.name));

/** A photo, whether or not the system said so. */
export const isPhoto = (file: Pick<File, 'type' | 'name'>): boolean => file.type.startsWith('image/') || isHeic(file);

export function decodeHeic(file: Blob): Promise<ImageBitmap> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./heic.worker.ts', import.meta.url), { type: 'module' });
    const stop = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    const fail = () => {
      stop();
      reject(new Error('Not a readable HEIC photo'));
    };
    const timer = setTimeout(fail, TIMEOUT_MS);
    worker.onerror = fail;
    worker.onmessage = ({ data }: MessageEvent<{ pixels: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } | null>) => {
      if (!data) return fail();
      stop();
      createImageBitmap(new ImageData(data.pixels, data.width, data.height)).then(resolve, reject);
    };
    file.arrayBuffer().then((bytes) => worker.postMessage(bytes, [bytes]), fail);
  });
}
