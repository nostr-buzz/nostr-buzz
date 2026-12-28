/**
 * The Android app around this page (android/): nostr.buzz in a window of the app's own. Such a window
 * lacks what a browser adds (notifications, sharing, downloads, pasting by button, keeping the screen
 * on), so the app does those, and the page's own code asks for them the way it does in a browser.
 *
 * Android opens this channel only to https://nostr.buzz itself, never to a frame inside it
 * (Page.java). The account's key never goes through it.
 */
import { language } from '@/lib/i18n';

interface Channel {
  postMessage: (message: string) => void;
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
}

export type AndroidNews = Record<string, unknown> & { type?: unknown };

const channel = (): Channel | undefined =>
  typeof window === 'undefined' ? undefined : (window as { buzzAndroid?: Channel }).buzzAndroid;

export const inAndroidApp = (): boolean => channel() !== undefined;

const listeners = new Set<(news: AndroidNews) => void>();
const waiting = new Map<number, (answer: AndroidNews) => void>();
let asked = 0;

export function onAndroidNews(listener: (news: AndroidNews) => void): void {
  listeners.add(listener);
}

export function tellAndroid(message: object): void {
  channel()?.postMessage(JSON.stringify(message));
}

export function askAndroid(message: object): Promise<AndroidNews> {
  return new Promise((resolve) => {
    waiting.set(++asked, resolve);
    tellAndroid({ ...message, ask: asked });
  });
}

function receive({ data }: MessageEvent<unknown>): void {
  let news: AndroidNews | null;
  try {
    news = typeof data === 'string' ? JSON.parse(data) as AndroidNews | null : null;
  } catch {
    return;
  }
  if (!news) return;
  if (news.type === 'reply') {
    const to = Number(news.to);
    waiting.get(to)?.(news);
    waiting.delete(to);
    return;
  }
  for (const listener of listeners) listener(news);
}

/* ----------------------------------- files ---------------------------------- */

/** A multiple of three, so every piece is whole in base64. */
const PIECE = 768 * 1024;
let files = 0;

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function mustWork(message: object): Promise<void> {
  if ((await askAndroid(message)).worked !== true) throw new Error('The app could not take the file');
}

/** Hands a file to the app piece by piece, each once the last has arrived, and returns its number there. */
async function hand(blob: Blob, name: string): Promise<number> {
  const file = ++files;
  await mustWork({ do: 'file', file, name, type: blob.type });
  for (let at = 0; at < blob.size; at += PIECE) await mustWork({ do: 'part', file, data: await base64(blob.slice(at, at + PIECE)) });
  return file;
}

async function share(data: ShareData = {}): Promise<void> {
  const shared: number[] = [];
  for (const file of data.files ?? []) shared.push(await hand(file, file.name));
  await mustWork({ do: 'share', title: data.title ?? '', text: data.text ?? '', url: data.url ? new URL(data.url, location.href).href : '', files: shared });
}

async function save(url: string, name: string): Promise<void> {
  // Read at once: the page may give the address up right after the click.
  const blob = await fetch(url).then((response) => response.blob());
  await mustWork({ do: 'save', file: await hand(blob, name || 'nostr-buzz') });
}

/** Files made in the page have an address only the page can read. */
const madeHere = (link: HTMLAnchorElement): boolean => link.hasAttribute('download') && /^(?:blob|data):/.test(link.href);

function saveDownloads(): void {
  const start = (link: HTMLAnchorElement) => void save(link.href, link.download).catch((error: unknown) => console.warn('Could not save the file', error));
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (!link || !madeHere(link)) return;
    event.preventDefault();
    start(link);
  }, true);
  // A link clicked by code may not be in the page at all.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (madeHere(this)) start(this);
    else click.call(this);
  };
}

/* ----------------------------- microphone, camera --------------------------- */

/** Tells the app while the page listens or sees, so a meeting goes on behind other apps. */
function watchMedia(): void {
  const devices = navigator.mediaDevices;
  if (!devices?.getUserMedia) return;
  const open = devices.getUserMedia.bind(devices);
  const live = new Set<MediaStreamTrack>();
  let told = '';
  let timer: ReturnType<typeof setInterval> | undefined;
  const look = () => {
    for (const track of live) if (track.readyState === 'ended') live.delete(track);
    const kinds = [...live].map((track) => track.kind);
    const now = JSON.stringify({ do: 'media', microphone: kinds.includes('audio'), camera: kinds.includes('video') });
    if (now !== told) channel()?.postMessage(told = now);
    if (live.size === 0) { clearInterval(timer); timer = undefined; }
  };
  devices.getUserMedia = async (wanted) => {
    const stream = await open(wanted);
    for (const track of stream.getTracks()) live.add(track);
    look();
    // A track that its own page stops says nothing.
    timer ??= setInterval(look, 2000);
    return stream;
  };
}

/* ----------------------------------- setup ---------------------------------- */

function keepAwake(): void {
  if ('wakeLock' in navigator) return;
  const held = new Set<object>();
  const tell = () => tellAndroid({ do: 'awake', on: held.size > 0 });
  const request = async () => {
    const lock = Object.assign(new EventTarget(), {
      type: 'screen' as const, released: false, onrelease: null,
      release: async () => {
        if (!held.delete(lock)) return;
        lock.released = true;
        tell();
      },
    });
    held.add(lock);
    tell();
    return lock;
  };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
}

/** The phone's bars take the page's colour, and the app its language. */
function showLook(): void {
  const meta = document.querySelector('meta[name="theme-color"]');
  const tell = () => tellAndroid({ do: 'look', color: meta?.getAttribute('content') ?? '', language: language() });
  tell();
  if (meta) new MutationObserver(tell).observe(meta, { attributes: true, attributeFilter: ['content'] });
}

/** Before anything on the page looks for what is added here. */
export function setupAndroidApp(): void {
  const app = channel();
  if (!app) return;
  app.onmessage = receive;
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: (data?: ShareData) => !!data && !!(data.files?.length || data.text || data.url || data.title) });
  if (navigator.clipboard) {
    Object.defineProperty(navigator.clipboard, 'readText', { configurable: true, value: async () => String((await askAndroid({ do: 'paste' })).text ?? '') });
  }
  saveDownloads();
  watchMedia();
  keepAwake();
  showLook();
}
