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

const SAFE_TYPES: Record<MediaKind, RegExp> = {
  image: /^image\/(?:jpeg|png|gif|webp|avif|bmp)$/,
  video: /^video\/(?:mp4|webm|ogg|quicktime|x-m4v|x-matroska)$/,
  audio: /^audio\/(?:mpeg|mp3|mp4|aac|ogg|opus|wav|x-wav|webm|flac|x-m4a)$/,
  file: /^$/,
};

/** Upper limits, so a huge file can't fill the device's memory. */
const LIMITS: Record<MediaKind, number> = {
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
    super('This file is too big to open here.');
  }
}

type Progress = (loaded: number, total?: number) => void;

/** Downloads a file with progress. Throws on HTTP errors, blocked sites and oversized files. */
export async function downloadBlob(url: string, kind: MediaKind, signal?: AbortSignal, onProgress?: Progress): Promise<Blob> {
  const response = await fetch(url, { signal, mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(`The server answered ${response.status}.`);
  const total = Number(response.headers.get('content-length')) || undefined;
  if (total && total > LIMITS[kind]) throw new MediaTooLargeError();
  const type = safeMediaType(response.headers.get('content-type'), kind);
  if (!response.body) return new Blob([await response.arrayBuffer()], { type });

  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    loaded += value.byteLength;
    if (loaded > LIMITS[kind]) {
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

const keyOf = (url: string, kind: MediaKind) => `${kind} ${url}`;

/** Already in memory? (Lets a picture show at once, without a loading flash.) */
export function peekBlobUrl(url: string, kind: MediaKind): string | undefined {
  if (url.startsWith('blob:') || url.startsWith('data:')) return url;
  return cache.get(keyOf(url, kind))?.objectUrl;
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
export function acquireBlobUrl(url: string, kind: MediaKind, onProgress?: (progress: number) => void): Promise<string> {
  if (url.startsWith('blob:') || url.startsWith('data:')) return Promise.resolve(url);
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
      let blob: Blob;
      try {
        blob = await downloadBlob(url, kind, controller.signal, report);
      } catch (error) {
        const fallback = kind === 'image' && !(error instanceof MediaTooLargeError) && !controller.signal.aborted ? proxied(url) : undefined;
        if (!fallback) throw error;
        blob = await downloadBlob(fallback, kind, controller.signal, report);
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

export function releaseBlobUrl(url: string, kind: MediaKind, onProgress?: (progress: number) => void): void {
  const key = keyOf(url, kind);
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
