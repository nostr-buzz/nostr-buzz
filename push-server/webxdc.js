/**
 * Small apps in one file (webxdc.org, .xdc: a ZIP with an index.html), served one file at a time.
 *
 * An app is a stranger's code. It is only ever answered to a frame, always with a CSP sandbox:
 * its page has no origin, so it can't read anything of nostr.buzz or of this server, and it can
 * ask the network for nothing but its own files. What it may say to the app around it goes
 * through `webxdc.js`, written here.
 */
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';

const inflate = promisify(inflateRaw);

export const MAX_APP_BYTES = 40 * 1024 * 1024;
/** Apps kept in memory, unopened: the least recently used goes first. */
const MAX_KEPT_BYTES = 160 * 1024 * 1024;
const MAX_FILE_BYTES = 40 * 1024 * 1024;
const MAX_FILES = 5000;
export const APP_HASH = /^[0-9a-f]{64}$/;

const TYPES = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json',
  wasm: 'application/wasm', txt: 'text/plain; charset=utf-8', xml: 'application/xml', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
};

/** The files of a ZIP, by name. Throws when it isn't one. */
export function readZip(bytes) {
  let end = bytes.length - 22;
  while (end >= 0 && end > bytes.length - 65_600 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50) throw new Error('Not a ZIP');
  const count = bytes.readUInt16LE(end + 10);
  if (count > MAX_FILES) throw new Error('Too many files');
  let at = bytes.readUInt32LE(end + 16);
  const files = new Map();
  for (let index = 0; index < count; index++) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== 0x02014b50) throw new Error('Broken ZIP');
    const nameLength = bytes.readUInt16LE(at + 28);
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength).replace(/^\.?\/+/, '');
    if (name && !name.endsWith('/')) files.set(name, { method: bytes.readUInt16LE(at + 10), packed: bytes.readUInt32LE(at + 20), size: bytes.readUInt32LE(at + 24), offset: bytes.readUInt32LE(at + 42) });
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return files;
}

async function unpack(bytes, entry) {
  if (entry.size > MAX_FILE_BYTES || entry.offset + 30 > bytes.length || bytes.readUInt32LE(entry.offset) !== 0x04034b50) throw new Error('Broken file');
  const start = entry.offset + 30 + bytes.readUInt16LE(entry.offset + 26) + bytes.readUInt16LE(entry.offset + 28);
  const data = bytes.subarray(start, start + entry.packed);
  if (entry.method === 0) return data;
  if (entry.method !== 8) throw new Error('Unknown packing');
  // Never more than it said it would be, so a small file can't fill the memory.
  return entry.size ? inflate(data, { maxOutputLength: entry.size }) : Buffer.alloc(0);
}

/** What an app may do: its own files, its own inline code, and nothing else on the network. */
export function appPolicy(base, frames) {
  return [
    'sandbox allow-scripts allow-forms allow-pointer-lock', "default-src 'none'",
    `script-src ${base} 'unsafe-inline' 'unsafe-eval' blob: data:`, `style-src ${base} 'unsafe-inline' blob: data:`, `img-src ${base} blob: data:`, `media-src ${base} blob: data:`, `font-src ${base} blob: data:`,
    `connect-src ${base} blob: data:`, `worker-src ${base} blob:`, `frame-src ${base}`, "form-action 'none'", "base-uri 'none'", "webrtc 'block'", `frame-ancestors ${frames.join(' ')}`,
  ].join('; ');
}

/** `<script src="webxdc.js">` of every app. Plain and self-contained: it runs beside a stranger's code. */
export const CLIENT = `(() => {
  'use strict';
  if (window.webxdc) return;
  // Direct connections between computers go around the policy that keeps an app off the network.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport']) { try { delete window[name]; Object.defineProperty(window, name, { value: undefined }); } catch {} }
  let start = {};
  try { start = JSON.parse(window.name) || {}; } catch {}
  const tell = (type, data) => window.parent.postMessage({ webxdc: type, ...data }, '*');
  // A page without an origin has no storage of its own: the app around it keeps this one.
  const shelf = (kept, save) => {
    const items = new Map(Object.entries(kept || {}));
    let timer;
    const changed = () => { if (!save) return; clearTimeout(timer); timer = setTimeout(() => tell('storage', { items: Object.fromEntries(items) }), 250); };
    const base = {
      getItem: (key) => items.has(String(key)) ? items.get(String(key)) : null,
      setItem: (key, value) => { items.set(String(key), String(value)); changed(); },
      removeItem: (key) => { items.delete(String(key)); changed(); },
      clear: () => { items.clear(); changed(); },
      key: (index) => [...items.keys()][index] ?? null,
    };
    return new Proxy(base, {
      get: (target, key) => key === 'length' ? items.size : key in target ? target[key] : typeof key === 'string' && items.has(key) ? items.get(key) : undefined,
      set: (target, key, value) => { target.setItem(key, value); return true; },
      deleteProperty: (target, key) => { target.removeItem(key); return true; },
      has: (target, key) => key in target || items.has(String(key)),
      ownKeys: () => [...items.keys()],
      getOwnPropertyDescriptor: (target, key) => items.has(String(key)) ? { value: items.get(String(key)), writable: true, enumerable: true, configurable: true } : undefined,
    });
  };
  for (const [name, value] of [['localStorage', shelf(start.storage, true)], ['sessionStorage', shelf({}, false)]]) {
    try { Object.defineProperty(window, name, { value, configurable: true }); } catch {}
  }
  let listener; let room;
  const updates = [];
  const waiting = new Map();
  let asked = 0;
  addEventListener('message', ({ source, data }) => {
    if (source !== window.parent || !data || typeof data !== 'object') return;
    if (data.webxdc === 'updates') for (const update of data.updates) { updates.push(update); if (listener) listener(update); }
    else if (data.webxdc === 'live' && room && room.listener) room.listener(new Uint8Array(data.data));
    else if (data.webxdc === 'answer') { const wait = waiting.get(data.id); waiting.delete(data.id); if (wait) data.error ? wait.reject(new Error(data.error)) : wait.resolve(); }
  });
  const ask = (type, data) => new Promise((resolve, reject) => { const id = ++asked; waiting.set(id, { resolve, reject }); tell(type, { id, ...data }); });
  window.webxdc = {
    selfAddr: start.selfAddr || 'guest', selfName: start.selfName || 'Guest',
    sendUpdateInterval: 10000, sendUpdateMaxSize: 32000,
    sendUpdate: (update) => tell('update', { update: JSON.parse(JSON.stringify(update)) }),
    setUpdateListener: (callback, serial = 0) => { listener = undefined; for (const update of updates) if (update.serial > serial) callback(update); listener = callback; return Promise.resolve(); },
    getAllUpdates: () => Promise.resolve([...updates]),
    sendToChat: async (message) => {
      let file;
      if (message && message.file) {
        const { name, blob, base64, plainText } = message.file;
        file = { name: String(name), blob: blob || new Blob([base64 ? Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)) : String(plainText ?? '')]) };
      }
      return ask('chat', { text: message && message.text ? String(message.text) : '', file });
    },
    importFiles: (filter = {}) => new Promise((resolve) => {
      const input = Object.assign(document.createElement('input'), { type: 'file', multiple: !!filter.multiple, accept: [...(filter.extensions || []), ...(filter.mimeTypes || [])].join(',') });
      input.onchange = () => resolve([...input.files]);
      input.click();
    }),
    joinRealtimeChannel: () => {
      if (room) throw new Error('Already joined');
      tell('join', {});
      room = {
        setListener: (callback) => { room.listener = callback; },
        send: (data) => { if (!(data instanceof Uint8Array)) throw new Error('Uint8Array expected'); if (data.length > 128000) throw new Error('Too big'); tell('live', { data: data.slice() }); },
        leave: () => { room = undefined; tell('leave', {}); },
      };
      return room;
    },
  };
  tell('ready', {});
})();
`;

/** @param {{ download: (url: string, maxBytes: number) => Promise<Buffer> }} options */
export function openWebxdc({ download }) {
  /** sha256 -> { bytes, files } */
  const apps = new Map();
  const loading = new Map();

  async function load(url, hash) {
    const bytes = await download(url, MAX_APP_BYTES);
    if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error('Another file');
    const files = readZip(bytes);
    if (!files.has('index.html')) throw new Error('Not a webxdc app');
    apps.set(hash, { bytes, files });
    let kept = 0;
    for (const app of apps.values()) kept += app.bytes.length;
    for (const [old, app] of apps) {
      if (kept <= MAX_KEPT_BYTES || old === hash) break;
      apps.delete(old);
      kept -= app.bytes.length;
    }
  }

  return {
    /** Fetches an app, once however many ask, so its files can be served. */
    async prepare(url, hash) {
      if (apps.has(hash)) return;
      if (!loading.has(hash)) {
        if (loading.size >= 3) throw new Error('Busy');
        loading.set(hash, load(url, hash).finally(() => loading.delete(hash)));
      }
      await loading.get(hash);
    },
    /** One file of a prepared app: `{ type, body }`, or undefined. */
    async file(hash, name) {
      const app = apps.get(hash);
      if (!app) return undefined;
      apps.delete(hash);
      apps.set(hash, app);
      if (name === 'webxdc.js') return { type: TYPES.js, body: Buffer.from(CLIENT) };
      const entry = app.files.get(name);
      if (!entry) return undefined;
      const type = TYPES[name.split('.').at(-1).toLowerCase()] ?? 'application/octet-stream';
      let body = await unpack(app.bytes, entry);
      if (type === TYPES.html) {
        // Before anything of the app's own, so the storage it expects is there.
        const text = body.toString('utf8');
        const depth = '../'.repeat(name.split('/').length - 1);
        const tag = `<script src="${depth}webxdc.js"></script>`;
        body = Buffer.from(/<head[^>]*>/i.test(text) ? text.replace(/<head[^>]*>/i, (head) => head + tag) : /^\s*<!doctype[^>]*>/i.test(text) ? text.replace(/^\s*<!doctype[^>]*>/i, (head) => head + tag) : tag + text);
      }
      return { type, body };
    },
  };
}
