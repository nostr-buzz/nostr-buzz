import type { CSSProperties } from 'react';

/** Pixel size of a picture or video, as in NIP-94 `dim` ("1080x1920"). */
export interface MediaSize {
  width: number;
  height: number;
}

export function parseDim(value: string | undefined): MediaSize | undefined {
  const match = value?.trim().match(/^(\d{1,5})x(\d{1,5})$/);
  if (!match) return undefined;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

export function formatDim(size: MediaSize): string {
  return `${Math.round(size.width)}x${Math.round(size.height)}`;
}

/** Sizes learned once a picture has loaded, so it gets the right box when shown again. */
const learned = new Map<string, MediaSize>();
const MAX_LEARNED = 3000;

export function rememberMediaSize(url: string, size: MediaSize): void {
  if (!(size.width > 0 && size.height > 0)) return;
  learned.delete(url);
  learned.set(url, size);
  if (learned.size > MAX_LEARNED) learned.delete(learned.keys().next().value!);
}

export function knownMediaSize(url: string | undefined): MediaSize | undefined {
  return url ? learned.get(url) : undefined;
}

/** Width over height, kept within limits so a panorama or a long strip still gets a sane box. */
export function frameRatio(size: MediaSize | undefined, fallback: number, min = 0.5, max = 2.4): number {
  if (!size) return fallback;
  return Math.min(max, Math.max(min, size.width / size.height));
}

/** Smallest box for a tiny picture, so it can still be tapped (CSS pixels). */
const MIN_PICTURE_BOX = 48;

/**
 * The widest a `ratio` box may be (CSS pixels) without enlarging the picture in it: a picture
 * smaller than the post keeps its own size, a larger one is fitted to the post.
 */
export function naturalBoxWidth(size: MediaSize | undefined, ratio: number): number | undefined {
  if (!size) return undefined;
  return Math.max(MIN_PICTURE_BOX, Math.round(Math.min(size.width, size.height * ratio)));
}

async function videoSize(file: File): Promise<MediaSize | undefined> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<MediaSize | undefined>((resolve) => {
      const video = document.createElement('video');
      const done = (size?: MediaSize) => {
        clearTimeout(timer);
        video.onloadedmetadata = null;
        video.onerror = null;
        video.removeAttribute('src');
        video.load();
        resolve(size);
      };
      const timer = setTimeout(() => done(), 8000);
      video.preload = 'metadata';
      video.muted = true;
      video.onloadedmetadata = () => done(video.videoWidth > 0 && video.videoHeight > 0 ? { width: video.videoWidth, height: video.videoHeight } : undefined);
      video.onerror = () => done();
      video.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The size of a picture or video file, measured on the device before upload. */
export async function measureMediaFile(file: File): Promise<MediaSize | undefined> {
  try {
    if (file.type.startsWith('image/') && typeof createImageBitmap !== 'undefined') {
      const bitmap = await createImageBitmap(file);
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size.width > 0 && size.height > 0 ? size : undefined;
    }
    if (file.type.startsWith('video/') && typeof document !== 'undefined') return await videoSize(file);
  } catch {
    // Unknown size: the post still works, readers learn it when it loads.
  }
  return undefined;
}

/** Tallest a photo or video may be in a post (a CSS length; galleries lower it). */
export const MEDIA_MAX_HEIGHT = 'var(--media-max-height, min(70svh, 40rem))';

/** A box of `ratio` that is as wide as it can be without passing the post's media height. */
export function fittedMediaStyle(ratio: number): CSSProperties {
  return { aspectRatio: ratio, width: `min(100%, calc(${MEDIA_MAX_HEIGHT} * ${ratio.toFixed(4)}))` };
}
