/// <reference lib="webworker" />
/**
 * Notification pictures for the service worker.
 *
 * A browser downloads a notification's icon before it shows the notification, and waits a
 * long time for a slow host. An incoming call must never wait on someone's avatar server,
 * so the worker downloads pictures itself, within a short budget, and hands the browser the
 * bytes (a data: URL). A picture that arrives late is kept for the next notification.
 */

const CACHE = 'nostr-buzz-notification-icons-v1';
const TYPES = /^image\/(?:png|jpeg|webp|gif|avif)$/;
/** Avatars are often several megabytes; they are drawn down to this size. */
const SIZE = 192;
const MAX_DOWNLOAD = 8 * 1024 * 1024;
/** Without a canvas to shrink it, only a small file can travel inside a notification. */
const MAX_INLINE = 96 * 1024;
const MAX_ENTRIES = 64;
const REFRESH_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
const DOWNLOAD_TIMEOUT_MS = 8000;

/** Ready pictures for this worker's lifetime: URL -> data: URL. */
const ready = new Map<string, string>();
const loading = new Map<string, Promise<string | undefined>>();

async function toDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(binary)}`;
}

/** Draw the middle square of an image at icon size. Undefined when this browser cannot. */
async function shrink(blob: Blob): Promise<Blob | undefined> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return undefined;
  const bitmap = await createImageBitmap(blob);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    if (!side) return undefined;
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    bitmap.close();
  }
}

async function download(url: string, sameOrigin: boolean): Promise<Blob | undefined> {
  const response = await fetch(url, {
    ...(sameOrigin ? {} : { mode: 'cors' as const, credentials: 'omit' as const, referrerPolicy: 'no-referrer' as const }),
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!response.ok || !TYPES.test(type) || Number(response.headers.get('content-length') ?? 0) > MAX_DOWNLOAD) return undefined;
  const blob = await response.blob();
  if (!blob.size || blob.size > MAX_DOWNLOAD) return undefined;
  const typed = new Blob([blob], { type });
  const small = await shrink(typed).catch(() => undefined);
  if (small?.size) return small;
  return typed.size <= MAX_INLINE ? typed : undefined;
}

async function trim(cache: Cache): Promise<void> {
  const keys = await cache.keys();
  // The cache lists entries in insertion order: the oldest go first.
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) await cache.delete(key);
}

async function load(url: string, sameOrigin: boolean): Promise<string | undefined> {
  const cache = typeof caches === 'undefined' ? undefined : await caches.open(CACHE).catch(() => undefined);
  const cached = await cache?.match(url).catch(() => undefined);
  const refresh = async () => {
    const blob = await download(url, sameOrigin);
    if (!blob) return undefined;
    const value = await toDataUrl(blob);
    ready.set(url, value);
    if (cache) {
      await cache.delete(url).catch(() => false);
      await cache.put(url, new Response(blob, { headers: { 'Content-Type': blob.type, 'x-cached-at': String(Date.now()) } })).catch(() => undefined);
      await trim(cache).catch(() => undefined);
    }
    return value;
  };
  if (cached) {
    const value = await toDataUrl(await cached.blob());
    ready.set(url, value);
    // A changed picture at the same address is picked up for the next notification.
    if (Date.now() - Number(cached.headers.get('x-cached-at') ?? 0) > REFRESH_AFTER_MS) {
      keepAlive(refresh().catch(() => undefined));
    }
    return value;
  }
  return refresh();
}

const background = new Set<Promise<unknown>>();
function keepAlive(work: Promise<unknown>): void {
  background.add(work);
  void work.finally(() => background.delete(work));
}

/** Downloads that outlived their budget. A push handler waits for them so they are not cut off. */
export async function settleNotificationIcons(): Promise<void> {
  await Promise.allSettled([...background]);
}

/** A picture already downloaded by this worker, without waiting. */
export function readyNotificationIcon(url: string | undefined): string | undefined {
  return url ? ready.get(url) : undefined;
}

/**
 * The picture as a data: URL, or undefined when it is not ready within `budgetMs`.
 * The download carries on in the background for next time.
 */
export function notificationIcon(url: string | undefined, budgetMs: number, sameOrigin = false): Promise<string | undefined> {
  if (!url) return Promise.resolve(undefined);
  const known = ready.get(url);
  if (known) return Promise.resolve(known);
  let work = loading.get(url);
  if (!work) {
    work = load(url, sameOrigin).catch(() => undefined);
    loading.set(url, work);
    void work.finally(() => loading.delete(url));
    keepAlive(work);
  }
  return Promise.race([work, new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), budgetMs))]);
}
