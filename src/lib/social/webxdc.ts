import type { NostrEvent } from '@nostrify/nostrify';

import { PUSH_SERVER } from '@/lib/push/client';
import { sanitizeUrl } from '@/lib/sanitize';

/** Small apps in one file (webxdc.org), shared as files (kind 1063). */
export const WEBXDC_MIME = 'application/x-webxdc';
/** What an app wants its players to share: kept (4932), and only live (20932). */
export const WEBXDC_UPDATE = 4932;
export const WEBXDC_LIVE = 20932;

export interface Webxdc { url: string; hash: string; name: string; size?: number; image?: string; /** What ties the players of one shared app together. */ room?: string }

export function webxdcOf(event: Pick<NostrEvent, 'kind' | 'tags'>): Webxdc | undefined {
  if (event.kind !== 1063) return;
  const tag = (name: string) => event.tags.find(([key, value]) => key === name && value)?.[1];
  const url = sanitizeUrl(tag('url'));
  const hash = tag('x')?.toLowerCase();
  if (tag('m')?.toLowerCase() !== WEBXDC_MIME || !url || !hash || !/^[0-9a-f]{64}$/.test(hash)) return;
  const size = Number(tag('size'));
  const room = tag('webxdc');
  return {
    url, hash, name: (tag('name') ?? tag('alt')?.replace(/^Webxdc app:\s*/i, '') ?? '').trim().slice(0, 80) || 'App', size: size > 0 ? size : undefined, image: sanitizeUrl(tag('image')),
    room: room && /^[\w.:-]{1,100}$/.test(room) ? room : undefined,
  };
}

export const isWebxdc = (event: Pick<NostrEvent, 'kind' | 'tags'>): boolean => !!webxdcOf(event);

/** Most an update may weigh, and how far apart two of them are sent. */
const MAX_UPDATE = 32_000;
export const UPDATE_GAP_MS = 3000;
export const MAX_LIVE_BYTES = 128_000;

export interface AppUpdate { payload: unknown; info?: string; document?: string; summary?: string }

const text = (value: unknown, max: number) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;

/** What an app asked to share, or undefined when it is not something to publish. */
export function readUpdate(value: unknown): AppUpdate | undefined {
  if (!value || typeof value !== 'object' || !('payload' in value)) return;
  const { payload, info, document, summary } = value as Record<string, unknown>;
  try {
    if (payload === undefined || JSON.stringify(payload).length > MAX_UPDATE) return;
  } catch {
    return;
  }
  return { payload, info: text(info, 200), document: text(document, 100), summary: text(summary, 100) };
}

export const updateTemplate = (room: string, update: AppUpdate) => ({
  kind: WEBXDC_UPDATE, content: JSON.stringify(update.payload),
  tags: [['i', room], ['alt', 'Webxdc update'], ...(['info', 'document', 'summary'] as const).flatMap((name) => update[name] ? [[name, update[name]]] : [])],
});

export function parseUpdate(event: NostrEvent, room: string): AppUpdate | undefined {
  if (event.kind !== WEBXDC_UPDATE || event.content.length > MAX_UPDATE * 2 || !event.tags.some(([name, value]) => name === 'i' && value === room)) return;
  const tag = (name: string) => event.tags.find(([key]) => key === name)?.[1];
  try {
    return readUpdate({ payload: JSON.parse(event.content), info: tag('info'), document: tag('document'), summary: tag('summary') });
  } catch {
    return;
  }
}

export const canOpenApps = !!PUSH_SERVER;

/** Has the server fetch an app and check it is the file its post names. Gives the page to frame. */
export async function prepareApp(app: Webxdc, signal: AbortSignal): Promise<string> {
  const response = await fetch(`${PUSH_SERVER}/xdc?${new URLSearchParams({ url: app.url, x: app.hash })}`, { method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(75_000)]) });
  if (!response.ok) throw new Error(String(response.status));
  return `${PUSH_SERVER}/xdc/${app.hash}/index.html`;
}

/* What an app keeps for itself, on this device: its page has no storage of its own. */
const STORE = 'nostr-buzz:app-data';
const MAX_APPS = 12;
const MAX_DATA = 150_000;

function kept(): Record<string, Record<string, string>> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    return value && typeof value === 'object' ? value as Record<string, Record<string, string>> : {};
  } catch {
    return {};
  }
}

export const appData = (hash: string): Record<string, string> => kept()[hash] ?? {};

export function keepAppData(hash: string, items: unknown): void {
  if (!items || typeof items !== 'object') return;
  const entries = Object.entries(items).filter((entry): entry is [string, string] => typeof entry[1] === 'string');
  if (JSON.stringify(entries).length > MAX_DATA) return;
  try {
    const { [hash]: _old, ...others } = kept();
    localStorage.setItem(STORE, JSON.stringify({ ...Object.fromEntries(Object.entries(others).slice(-MAX_APPS + 1)), [hash]: Object.fromEntries(entries) }));
  } catch { /* No room: the app starts over next time. */ }
}
