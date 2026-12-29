import { t, tf } from '@/lib/i18n';
import { type PictureSize, resizedPictureUrl } from '@/lib/media/pictures';
import { PUSH_SERVER } from '@/lib/push/client';

/**
 * Media from posts and chats is downloaded by the app and shown from a blob: URL, so the page
 * never exposes the original address (copy, open in new tab, inspect) and files save from memory.
 *
 * Blob URLs belong to this site's origin. A file must therefore never keep a type the browser
 * would run as a page (HTML, SVG, XML…): only the media types below survive, anything else
 * becomes a plain download (application/octet-stream).
 */
export type MediaKind = 'image' | 'video' | 'audio' | 'file';
/**
 * Emoji downloads have a separate cache namespace and never use the preview server.
 * 'avatar' and 'photo' are pictures made smaller by our server first (lib/media/pictures.ts);
 * 'tiny' is its blurred preview, and 'image' is always the original.
 */
export type BlobKind = MediaKind | 'emoji' | 'thumbnail' | 'original-avatar' | PictureSize;

const mediaKindOf = (kind: BlobKind): MediaKind => (kind === 'video' || kind === 'audio' || kind === 'file' ? kind : 'image');

/** A resizable kind for a link our server can't resize is the original, under one cache key. */
function plainKind(url: string, kind: BlobKind): BlobKind {
  if (kind === 'avatar' && !resizedPictureUrl(url, kind)) return 'original-avatar';
  return kind === 'photo' && !resizedPictureUrl(url, kind) ? 'image' : kind;
}

export const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

const SAFE_TYPES: Record<MediaKind, RegExp> = {
  image: /^image\/(?:jpeg|png|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$/,
  video: /^video\/(?:mp4|webm|ogg|quicktime|x-m4v|x-matroska)$/,
  audio: /^audio\/(?:mpeg|mp3|mp4|aac|ogg|opus|wav|x-wav|webm|flac|x-m4a)$/,
  file: /^$/,
};

/** Upper limits, so a huge file can't fill the device's memory. */
export const MAX_MEDIA_BYTES: Readonly<Record<MediaKind, number>> = {
  image: 30 * 1024 * 1024,
  video: 250 * 1024 * 1024,
  audio: 60 * 1024 * 1024,
  file: 250 * 1024 * 1024,
};

/** Media kept in memory for reuse; the least recently used goes first. */
const CACHE_BYTES = 160 * 1024 * 1024;

export function safeMediaType(type: string | null | undefined, kind: MediaKind): string {
  const clean = (type ?? '').split(';')[0].trim().toLowerCase();
  return SAFE_TYPES[kind].test(clean) ? clean : 'application/octet-stream';
}

export class MediaTooLargeError extends Error {
  constructor() {
    super(t('This file is too big to open here.'));
  }
}

/** Fetch failed before a response was available, including a browser CORS denial. */
export class EmojiNetworkError extends Error {}

type Progress = (loaded: number, total?: number) => void;

const RASTER = /^image\/(?:jpeg|png|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$/;

/** An SVG file? By its type, its name, or its first bytes (servers often send it as text). */
async function isSvg(blob: Blob, type: string, url?: string): Promise<boolean> {
  if (type === 'image/svg+xml') return true;
  if (RASTER.test(type)) return false;
  if (url && /\.svg(?:[?#]|$)/i.test(url)) return true;
  const head = (await blob.slice(0, 1024).text()).trimStart().toLowerCase();
  return head.startsWith('<svg') || ((head.startsWith('<?xml') || head.startsWith('<!doctype svg')) && head.includes('<svg'));
}

/** The drawing size of an SVG: its own size, else its viewBox, else a square. */
function svgSize(markup: string, image: HTMLImageElement): { width: number; height: number } {
  if (image.naturalWidth > 0 && image.naturalHeight > 0) return { width: image.naturalWidth, height: image.naturalHeight };
  const box = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(markup);
  const width = Number(box?.[1]);
  const height = Number(box?.[2]);
  return width > 0 && height > 0 ? { width, height } : { width: 1024, height: 1024 };
}

/**
 * Draws an SVG into a PNG. It looks the same, but can never run code: SVG files may carry
 * scripts, and blob: URLs share this site's origin. (Drawn as an <img>, the SVG itself runs
 * nothing and loads nothing.)
 */
export async function rasterizeSvg(svg: Blob): Promise<Blob> {
  const markup = await svg.text();
  const source = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    const size = svgSize(markup, image);
    // Sharp on high-density screens: the long side between 512 and 2048 pixels.
    const scale = Math.min(2048, Math.max(512, Math.max(size.width, size.height) * 2)) / Math.max(size.width, size.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(size.width * scale));
    canvas.height = Math.max(1, Math.round(size.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error(t("This picture can't be shown."));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((png) => (png ? resolve(png) : reject(new Error(t("This picture can't be shown.")))), 'image/png'),
    );
  } finally {
    URL.revokeObjectURL(source);
  }
}

/** A picture ready to show: SVGs become PNGs, anything else keeps only a safe image type. */
export async function toDisplayImage(blob: Blob, type: string | null | undefined, url?: string): Promise<Blob> {
  const clean = (type ?? '').split(';')[0].trim().toLowerCase();
  if (await isSvg(blob, clean, url)) return rasterizeSvg(blob);
  return new Blob([blob], { type: safeMediaType(clean, 'image') });
}

/** Downloads a file with progress. Throws on HTTP errors, blocked sites and oversized files. */
export async function downloadBlob(url: string, kind: BlobKind, signal?: AbortSignal, onProgress?: Progress): Promise<Blob> {
  const blob = await downloadRaw(url, kind, signal, onProgress);
  if (mediaKindOf(kind) !== 'image') return blob;
  const image = await toDisplayImage(blob, blob.type, url);
  if (kind === 'emoji' && (!RASTER.test(image.type) || !image.size)) throw new Error(t("This emoji isn't a supported image."));
  return image;
}

async function downloadRaw(url: string, kind: BlobKind, signal?: AbortSignal, onProgress?: Progress): Promise<Blob> {
  const mediaKind = mediaKindOf(kind);
  const response = await fetch(url, { signal, mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' }).catch((error: unknown) => {
    if (kind === 'emoji' && error instanceof TypeError && !signal?.aborted) throw new EmojiNetworkError(error.message);
    throw error;
  });
  if (!response.ok) throw new Error(tf('The server answered {status}.', { status: response.status }));
  // Pictures keep their declared type for now: toDisplayImage decides what is safe to show.
  const declared = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const type = mediaKind === 'image' ? declared : safeMediaType(declared, mediaKind);
  return readBoundedBlob(response, kind === 'thumbnail' ? MAX_THUMBNAIL_BYTES : MAX_MEDIA_BYTES[mediaKind], type, onProgress);
}

/** Enforce the limit against received bytes even if the server omits or understates the size. */
export async function readBoundedBlob(response: Response, maxBytes: number, type: string, onProgress?: Progress): Promise<Blob> {
  const total = Number(response.headers.get('content-length')) || undefined;
  if (total && total > maxBytes) {
    await response.body?.cancel();
    throw new MediaTooLargeError();
  }
  if (!response.body) {
    if (maxBytes === MAX_THUMBNAIL_BYTES) throw new Error(t("This picture can't be shown."));
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > maxBytes) throw new MediaTooLargeError();
    return new Blob([bytes], { type });
  }

  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    loaded += value.byteLength;
    if (loaded > maxBytes) {
      await reader.cancel();
      throw new MediaTooLargeError();
    }
    chunks.push(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer);
    onProgress?.(loaded, total);
  }
  return new Blob(chunks, { type });
}

/** Our own server fetches pictures from sites that don't let browsers read them directly. */
function proxied(url: string): string | undefined {
  if (!PUSH_SERVER || url.startsWith(`${PUSH_SERVER}/`)) return undefined;
  return `${PUSH_SERVER}/preview/image?url=${encodeURIComponent(url)}`;
}

/**
 * Custom emoji are small, used again and again, and never change at the same address, so
 * they are kept on the device: the picker and old chats show them at once, also offline.
 * Only pictures that already passed the safety checks above are stored.
 */
const EMOJI_CACHE = 'nostr-buzz-emoji-v1';
const MAX_STORED_EMOJI_BYTES = 1024 * 1024;
const MAX_STORED_EMOJI = 1500;

const AVATAR_CACHE = 'nostr-buzz-avatars-v1';
const AVATAR_REFRESH_MS = 3 * 24 * 60 * 60 * 1000;

async function storedRaster(url: string, cacheName: string) {
  try {
    if (typeof caches === 'undefined') return undefined;
    const response = await (await caches.open(cacheName)).match(url);
    if (!response) return undefined;
    const blob = await response.blob();
    const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (RASTER.test(type) && blob.size > 0) return { blob: new Blob([blob], { type }), savedAt: Number(response.headers.get('x-cached-at')) };
  } catch {
    return undefined;
  }
}

async function storeRaster(url: string, blob: Blob, cacheName: string): Promise<void> {
  try {
    const avatar = cacheName === AVATAR_CACHE;
    if (typeof caches === 'undefined' || blob.size > (avatar ? 512 * 1024 : MAX_STORED_EMOJI_BYTES) || !RASTER.test(blob.type)) return;
    const cache = await caches.open(cacheName);
    await cache.put(url, new Response(blob, { headers: { 'Content-Type': blob.type, 'x-cached-at': String(Date.now()) } }));
    // Entries are listed oldest first.
    const keys = await cache.keys();
    for (const key of keys.slice(0, Math.max(0, keys.length - (avatar ? 200 : MAX_STORED_EMOJI)))) await cache.delete(key);
  } catch {
    // Storage is full or blocked (private window): the emoji still shows from memory.
  }
}

/**
 * Some emoji packs link to a picture through another site's resizer
 * (`https://site/_next/image?url=<the real picture>&w=64`). When that site refuses, the real
 * picture is usually still there. Returns its address, held to the same rules as any other
 * emoji address (https, no credentials); the download is checked like every emoji.
 */
export function unwrappedImageUrl(url: string): string | undefined {
  try {
    const outer = new URL(url);
    if (!outer.pathname.endsWith('/_next/image')) return undefined;
    const inner = new URL(outer.searchParams.get('url') ?? '');
    if (inner.protocol !== 'https:' || inner.username || inner.password || inner.href === outer.href) return undefined;
    return inner.href;
  } catch {
    return undefined;
  }
}

/**
 * One file, with every way there is to get it: a smaller copy from our server, the original,
 * the real picture behind another site's resizer (emoji), or the original through our server.
 */
async function download(url: string, kind: BlobKind, signal: AbortSignal, report: Progress): Promise<Blob> {
  const resized = kind === 'avatar' || kind === 'photo' || kind === 'tiny' ? resizedPictureUrl(url, kind) : undefined;
  if (kind === 'tiny') {
    // Only worth having small: never the original instead.
    if (!resized) throw new Error(t("This picture can't be shown."));
    return downloadBlob(resized, kind, signal, report);
  }
  if (resized) {
    try {
      return await downloadBlob(resized, kind, signal, report);
    } catch (error) {
      // Our server couldn't make it (busy, refused, not a picture): the original, as before.
      if (signal.aborted) throw error;
    }
  }
  try {
    const blob = await downloadBlob(url, kind, signal, report);
    if (kind === 'emoji') void storeRaster(url, blob, EMOJI_CACHE);
    return blob;
  } catch (error) {
    if (signal.aborted) throw error;
    // An emoji pack may point at a site's image resizer that has since stopped serving it.
    const original = kind === 'emoji' ? unwrappedImageUrl(url) : undefined;
    if (original) {
      const blob = await downloadBlob(original, kind, signal, report);
      void storeRaster(url, blob, EMOJI_CACHE);
      return blob;
    }
    const picture = kind === 'image' || kind === 'avatar' || kind === 'original-avatar' || kind === 'photo';
    const fallback = picture && !(error instanceof MediaTooLargeError) ? proxied(url) : undefined;
    if (!fallback) throw error;
    return downloadBlob(fallback, kind, signal, report);
  }
}

interface Entry {
  promise: Promise<string>;
  objectUrl?: string;
  bytes: number;
  refs: number;
  used: number;
  progress?: number;
  listeners: Set<(progress: number) => void>;
  controller: AbortController;
}

const cache = new Map<string, Entry>();
let cachedBytes = 0;

const keyOf = (url: string, kind: BlobKind) => `${kind} ${url}`;

/** Already in memory? (Lets a picture show at once, without a loading flash.) */
export function peekBlobUrl(url: string, kind: BlobKind): string | undefined {
  if (url.startsWith('blob:') || url.startsWith('data:')) return url;
  return cache.get(keyOf(url, plainKind(url, kind)))?.objectUrl;
}

function evict(): void {
  if (cachedBytes <= CACHE_BYTES) return;
  const idle = [...cache.entries()].filter(([, entry]) => entry.refs === 0 && entry.objectUrl).sort(([, a], [, b]) => a.used - b.used);
  for (const [key, entry] of idle) {
    if (cachedBytes <= CACHE_BYTES) break;
    if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
    cachedBytes -= entry.bytes;
    cache.delete(key);
  }
}

/**
 * A blob: URL for `url`, downloaded once and shared. Call `releaseBlobUrl` when done with it.
 * `onProgress` gets 0..1 while a large file downloads (when its size is known).
 */
export function acquireBlobUrl(url: string, wanted: BlobKind, onProgress?: (progress: number) => void): Promise<string> {
  if (url.startsWith('blob:') || url.startsWith('data:')) return Promise.resolve(url);
  const kind = plainKind(url, wanted);
  const key = keyOf(url, kind);
  let entry = cache.get(key);
  if (!entry) {
    const controller = new AbortController();
    const created: Entry = { bytes: 0, refs: 0, used: Date.now(), listeners: new Set(), controller, promise: Promise.resolve('') };
    const report: Progress = (loaded, total) => {
      if (!total) return;
      created.progress = Math.min(1, loaded / total);
      for (const listener of created.listeners) listener(created.progress);
    };
    created.promise = (async () => {
      const avatar = kind === 'avatar' || kind === 'original-avatar';
      const address = kind === 'avatar' ? resizedPictureUrl(url, kind) ?? url : url;
      const persistAvatar = avatar && /^https?:\/\//i.test(url) && !/^static\d*\.klipy\.com$/i.test(new URL(url).hostname);
      const cacheName = persistAvatar ? AVATAR_CACHE : kind === 'emoji' ? EMOJI_CACHE : undefined;
      const saved = cacheName && await storedRaster(address, cacheName);
      const fetchBlob = () => download(url, kind, controller.signal, report);
      const blob = saved ? saved.blob : await fetchBlob();
      if (persistAvatar && !saved) void storeRaster(address, blob, AVATAR_CACHE);
      if (persistAvatar && saved && Date.now() - saved.savedAt > AVATAR_REFRESH_MS) {
        // A host can replace the bytes at the same URL. Keep the saved picture visible meanwhile.
        void fetchBlob().then(fresh => storeRaster(address, fresh, AVATAR_CACHE)).catch(() => undefined);
      }
      created.objectUrl = URL.createObjectURL(blob);
      created.bytes = blob.size;
      cachedBytes += blob.size;
      evict();
      return created.objectUrl;
    })();
    created.promise.catch(() => {
      if (cache.get(key) === created) cache.delete(key);
    });
    cache.set(key, created);
    entry = created;
  }
  entry.refs += 1;
  entry.used = Date.now();
  if (onProgress) {
    entry.listeners.add(onProgress);
    if (entry.progress !== undefined) onProgress(entry.progress);
  }
  return entry.promise;
}

export function releaseBlobUrl(url: string, kind: BlobKind, onProgress?: (progress: number) => void): void {
  const key = keyOf(url, plainKind(url, kind));
  const entry = cache.get(key);
  if (!entry) return;
  if (onProgress) entry.listeners.delete(onProgress);
  entry.refs = Math.max(0, entry.refs - 1);
  // Nobody wants it any more and it hasn't arrived: stop downloading.
  if (entry.refs === 0 && !entry.objectUrl) {
    entry.controller.abort();
    cache.delete(key);
    return;
  }
  evict();
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'application/pdf': 'pdf',
};

/** A tidy file name: the link's own name when it has one, otherwise nostr-buzz-<id>.<ext>. */
export function fileNameFor(url: string, type?: string, fallbackId?: string): string {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    if (/^[\w\-. ()]{1,80}\.[a-z0-9]{2,5}$/i.test(last)) return last;
  } catch {
    // Not a URL (a blob: or a bad link): make up a name.
  }
  const extension = type ? EXTENSIONS[type.split(';')[0]] : undefined;
  const id = fallbackId ?? Math.random().toString(36).slice(2, 10);
  return `nostr-buzz-${id}${extension ? `.${extension}` : ''}`;
}

/** Saves a blob: URL as a file. */
export function saveBlobUrl(blobUrl: string, name: string): void {
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
}
