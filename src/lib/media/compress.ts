/**
 * Photos and videos are made ready before they leave the device: no larger than needed, and
 * without the metadata a camera writes into them (the place it was taken, the phone, the time).
 * Animations, vector images and other files go out exactly as they are.
 */

import { decodeHeic, isHeic } from '@/lib/media/heic';

/** Longest side of a photo after preparation, enough for a sharp full-screen view. */
const MAX_EDGE = 2560;
/** A photo heavier than this is encoded again even when its size in pixels is fine. */
const MAX_BYTES = 1.5 * 1024 * 1024;
/** Bytes read to recognise metadata, transparency and animation. */
const HEAD_BYTES = 64 * 1024;

/** Files already prepared, so a retry or a second step never encodes a photo twice. */
const prepared = new WeakSet<File>();

interface Inspection {
  kind: 'jpeg' | 'png' | 'webp' | 'heic';
  exif: boolean;
  alpha: boolean;
  animated: boolean;
}

const ascii = (bytes: Uint8Array, text: string) => {
  outer: for (let i = 0; i + text.length <= bytes.length; i++) {
    for (let j = 0; j < text.length; j++) if (bytes[i + j] !== text.charCodeAt(j)) continue outer;
    return true;
  }
  return false;
};

function jpegHasExif(bytes: Uint8Array): boolean {
  let offset = 2;
  while (offset + 4 < bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1];
    if (marker === 0xda) break;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    // APP1 holds Exif (and XMP), where cameras keep location and device details.
    if (marker === 0xe1) return true;
    offset += 2 + length;
  }
  return false;
}

async function inspect(file: File): Promise<Inspection | undefined> {
  const type = file.type.toLowerCase();
  const kind = type === 'image/jpeg' || type === 'image/jpg' ? 'jpeg'
    : type === 'image/png' ? 'png'
    : type === 'image/webp' ? 'webp'
    : isHeic(file) ? 'heic'
    : undefined;
  if (!kind) return undefined;
  const bytes = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  if (kind === 'png') {
    const colorType = bytes[25];
    return { kind, exif: ascii(bytes, 'eXIf'), alpha: colorType === 4 || colorType === 6 || ascii(bytes, 'tRNS'), animated: ascii(bytes, 'acTL') };
  }
  if (kind === 'webp') {
    const extended = ascii(bytes.subarray(12, 16), 'VP8X');
    return { kind, exif: ascii(bytes, 'EXIF'), alpha: ascii(bytes.subarray(12, 16), 'VP8L') || (extended && (bytes[20] & 0x10) !== 0), animated: ascii(bytes, 'ANIM') };
  }
  return { kind, exif: kind === 'jpeg' ? jpegHasExif(bytes) : true, alpha: false, animated: false };
}

let webpSupport: boolean | undefined;
function canEncodeWebp(): boolean {
  if (webpSupport === undefined) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      webpSupport = canvas.toDataURL('image/webp').startsWith('data:image/webp');
    } catch {
      webpSupport = false;
    }
  }
  return webpSupport;
}

async function encode(bitmap: ImageBitmap, width: number, height: number, type: string, quality: number): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    return canvas.convertToBlob({ type, quality });
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

const EXTENSIONS: Record<string, string> = { 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/png': '.png' };

export interface PrepareOptions {
  signal?: AbortSignal;
  /** How far a video's compression is, from 0 to 1. */
  onProgress?: (fraction: number) => void;
  /** Compress videos; on unless the person turned it off in settings. */
  videos?: boolean;
}

/** The photo as something every browser shows: an iPhone photo becomes a JPEG, others stay as they are. */
export const openPhoto = async (file: File): Promise<File> => isHeic(file) ? prepareUpload(file) : file;

/** This browser can encode video (WebCodecs), so big videos can be made small enough to send. */
export function videoCompressionSupported(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';
}

/** A photo or video the editor can open: not an animation, whose movement would be lost. */
export function editableMedia(file: File): boolean {
  return /^image\/(?:jpeg|png|webp)$/.test(file.type) || (file.type.startsWith('video/') && videoCompressionSupported());
}

/** The compressor and its library load only when a video is actually sent. */
async function prepareVideo(file: File, { videos = true, signal, onProgress }: PrepareOptions): Promise<File> {
  if (!videos || !videoCompressionSupported()) return file;
  const { compressVideo } = await import('@/lib/media/video');
  const result = await compressVideo(file, { signal, onProgress });
  prepared.add(result);
  return result;
}

/**
 * The file as it should be uploaded. A photo is scaled down to 2560 px on its long side, turned
 * upright, and loses its camera metadata; a video is compressed to 720p (see `media/video`).
 * Returns the file itself when there is nothing to gain, and for anything else, or anything this
 * browser cannot decode.
 */
export async function prepareUpload(file: File, options: PrepareOptions = {}): Promise<File> {
  if (prepared.has(file)) return file;
  if (file.type.toLowerCase().startsWith('video/')) return prepareVideo(file, options);
  if (typeof createImageBitmap === 'undefined') return file;
  try {
    const info = await inspect(file);
    if (!info || info.animated) return file;
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      // Safari opens iPhone photos by itself; other browsers get a decoder for them.
      .catch((error: unknown) => { if (info.kind === 'heic') return decodeHeic(file); throw error; });
    try {
      const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
      const resize = scale < 1;
      // HEIC is re-encoded always: most other apps can't show it.
      const needed = resize || info.exif || info.kind === 'heic' || file.size > MAX_BYTES;
      if (!needed) return file;

      const webp = info.kind !== 'jpeg' && info.kind !== 'heic' && canEncodeWebp();
      if (info.alpha && !webp && !resize) return file;
      const type = info.alpha && !webp ? 'image/png' : webp ? 'image/webp' : 'image/jpeg';
      const quality = type === 'image/webp' ? 0.9 : 0.86;
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const blob = await encode(bitmap, width, height, type, quality);
      if (!blob || !blob.type.startsWith('image/')) return file;
      // Smaller, or required (privacy, size in pixels, compatibility); otherwise keep the original.
      if (blob.size >= file.size && !resize && !info.exif && info.kind !== 'heic') return file;
      const name = file.name.replace(/\.[^./\\]+$/, '') + (EXTENSIONS[blob.type] ?? '');
      const result = new File([blob], name || 'photo' + (EXTENSIONS[blob.type] ?? ''), { type: blob.type, lastModified: file.lastModified });
      prepared.add(result);
      return result;
    } finally {
      bitmap.close();
    }
  } catch {
    // Not decodable here (an unusual format): send it unchanged.
    return file;
  }
}
