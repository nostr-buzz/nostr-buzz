/**
 * GIF search through KLIPY (klipy.com), asked straight from the app.
 *
 * KLIPY's rules (docs.klipy.com/integration-requirements) shape this file: searches and media
 * loads come from the person's own browser, never through our servers; media URLs are used
 * exactly as returned and never copied elsewhere; results keep KLIPY's order. Its attribution
 * rule asks for "Search KLIPY" in the search field; the app's owner chose not to name the
 * service anywhere in the app, so the field says "Search GIFs".
 *
 * The key ships in the app (KLIPY keys are public) and comes from the build as
 * VITE_KLIPY_APP_KEY. Without one, GIF search is hidden.
 */

const API = 'https://api.klipy.com/api/v1';
const KEY = import.meta.env.VITE_KLIPY_APP_KEY?.trim() ?? '';
const PER_PAGE = 24;
const TIMEOUT_MS = 10_000;
/** The hosts KLIPY serves media from. A result pointing anywhere else is dropped. */
const MEDIA_HOSTS = new Set(['static.klipy.com', 'static1.klipy.com', 'static2.klipy.com']);
/** A random id for this device, so KLIPY can rank results; never the Nostr key. */
const CUSTOMER_KEY = 'nostr-buzz:gif-customer-id';

export const gifSearchAvailable = KEY.length > 0;

export interface GifMedia {
  url: string;
  width: number;
  height: number;
}

export interface Gif {
  slug: string;
  title: string;
  /** Small and moving, for the grid. */
  preview: GifMedia;
  /** A still of the preview, for people who reduce motion. */
  still?: GifMedia;
  /** What is sent. */
  full: GifMedia;
  mime: 'image/webp' | 'image/gif';
}

export interface GifPage {
  gifs: Gif[];
  hasNext: boolean;
}

/** `status` is KLIPY's HTTP status (429: too many searches); 0 means no answer or no key. */
export class GifSearchError extends Error {
  status: number;

  constructor(status: number) {
    super(`GIF search failed (${status})`);
    this.name = 'GifSearchError';
    this.status = status;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** KLIPY's answer is untrusted: only an https URL on its own hosts with a real size passes. */
function mediaOf(value: unknown): GifMedia | undefined {
  if (!isRecord(value) || typeof value.url !== 'string') return undefined;
  let parsed: URL;
  try {
    parsed = new URL(value.url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' || !MEDIA_HOSTS.has(parsed.hostname)) return undefined;
  const width = Number(value.width);
  const height = Number(value.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined;
  return { url: value.url, width: Math.round(width), height: Math.round(height) };
}

function gifOf(item: unknown): Gif | undefined {
  // Sponsored items are HTML for an iframe: never shown.
  if (!isRecord(item) || item.type === 'ad' || !isRecord(item.file)) return undefined;
  const files = item.file;
  const pick = (size: string, formats: readonly string[]) => {
    const set = files[size];
    if (!isRecord(set)) return undefined;
    for (const format of formats) {
      const media = mediaOf(set[format]);
      if (media) return { media, format };
    }
    return undefined;
  };
  // WebP moves like a GIF at a fraction of the size, and every current browser and app shows it.
  const moving = ['webp', 'gif'] as const;
  const preview = pick('sm', moving) ?? pick('xs', moving);
  const full = pick('md', moving) ?? pick('hd', moving);
  if (!preview || !full) return undefined;
  return {
    slug: typeof item.slug === 'string' ? item.slug : '',
    title: typeof item.title === 'string' ? item.title.trim().slice(0, 200) : '',
    preview: preview.media,
    still: pick('sm', ['jpg'])?.media,
    full: full.media,
    mime: full.format === 'webp' ? 'image/webp' : 'image/gif',
  };
}

function customerId(): string {
  try {
    let id = localStorage.getItem(CUSTOMER_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(CUSTOMER_KEY, id);
    }
    return id;
  } catch {
    return '';
  }
}

/** KLIPY's locale is a country code: the region of the browser's language, if it names one. */
function region(): string | undefined {
  const tag = typeof navigator === 'undefined' ? '' : navigator.language;
  const part = tag.split('-')[1];
  return part && /^[a-z]{2}$/i.test(part) ? part.toLowerCase() : undefined;
}

/** The timeout covers the body too. No cookies, and no page address in a Referer. */
async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const abort = new AbortController();
  const timer = window.setTimeout(() => abort.abort(), TIMEOUT_MS);
  const stop = () => abort.abort();
  signal?.addEventListener('abort', stop);
  try {
    const response = await fetch(url, { signal: abort.signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
      .catch(() => { throw new GifSearchError(0); });
    if (!response.ok) throw new GifSearchError(response.status);
    // A captive portal can answer 200 with a web page.
    return await response.json().catch(() => { throw new GifSearchError(0); });
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/** One page of results: trending without a query, matches with one. Pages count from 1. */
export async function fetchGifs(query: string, page: number, signal?: AbortSignal): Promise<GifPage> {
  if (!gifSearchAvailable) throw new GifSearchError(0);
  const q = query.trim();
  const params = new URLSearchParams({
    page: String(page),
    per_page: String(PER_PAGE),
    content_filter: 'medium',
    format_filter: 'webp,gif,jpg',
  });
  if (q) params.set('q', q);
  const customer = customerId();
  if (customer) params.set('customer_id', customer);
  const locale = region();
  if (locale) params.set('locale', locale);

  const body = await getJson(`${API}/${encodeURIComponent(KEY)}/gifs/${q ? 'search' : 'trending'}?${params}`, signal);
  const data = isRecord(body) && isRecord(body.data) ? body.data : undefined;
  const items = Array.isArray(data?.data) ? data.data : [];
  const gifs = items.flatMap((item) => {
    const gif = gifOf(item);
    return gif ? [gif] : [];
  });
  return { gifs, hasNext: data?.has_next === true };
}

/** Tells KLIPY a GIF was sent, which tunes its ranking. Best effort. */
export function reportGifSent(gif: Gif, query: string): void {
  if (!gifSearchAvailable || !gif.slug) return;
  fetch(`${API}/${encodeURIComponent(KEY)}/gifs/share/${encodeURIComponent(gif.slug)}`, {
    method: 'POST',
    // The message may close the picker, or the page, right away.
    keepalive: true,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customer_id: customerId(), q: query.trim() }),
  }).catch(() => {});
}

