/**
 * Mini apps: small web pages opened inside a chat. They are the "action" and "tool" Smart
 * Widgets of other Nostr apps (kind 30033), and talk to this app with the same messages
 * (`window.postMessage`, scope "sw-data"), so mini apps made for those apps work here.
 *
 * A mini app is someone else's page. It runs in a frame of its own origin, never sees the
 * user's key, gets the public profile only after the user agrees, and every event it wants
 * signed is shown to the user first.
 */
import type { NostrEvent } from '@nostrify/nostrify';

import { sanitizeUrl } from '@/lib/sanitize';

export const WIDGET_KIND = 30033;
/** Relays known to hold mini apps. */
export const MINI_APP_RELAYS = ['wss://nostr-02.yakihonne.com/', 'wss://relay.primal.net/', 'wss://relay.ditto.pub/', 'wss://nos.lol/'];
const SCOPE = 'sw-data';
const MAX_MESSAGE_BYTES = 64 * 1024;

export interface MiniApp {
  /** The page to open: always https, never this app's own origin. */
  url: string;
  title: string;
  icon?: string;
  /** A tool hands text back to the chat; an action only opens. */
  tool?: boolean;
}

/** The origin of a page, or undefined when it is this app's own (its frame could read our storage). */
export function appOrigin(url: string): string | undefined {
  try {
    const { origin } = new URL(url);
    return typeof location !== 'undefined' && origin === location.origin ? undefined : origin;
  } catch {
    return undefined;
  }
}

/** The host name shown to the user, so they always see whose page it is. */
export const appHost = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

/** A safe mini app from untrusted parts, or undefined. */
export function miniApp(url: string | undefined, title: string | undefined, icon?: string, tool?: boolean): MiniApp | undefined {
  const safe = sanitizeUrl(url);
  if (!safe || !appOrigin(safe)) return undefined;
  const name = (title ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return { url: safe, title: name || appHost(safe), icon: sanitizeUrl(icon), tool: tool || undefined };
}

/** The mini app a Smart Widget event (kind 30033) opens, if it is one. */
export function parseWidget(event: NostrEvent): MiniApp | undefined {
  if (event.kind !== WIDGET_KIND) return undefined;
  const type = event.tags.find(([name]) => name === 'l')?.[1];
  if (type !== 'action' && type !== 'tool') return undefined;
  const button = event.tags.find((tag) => tag[0] === 'button' && tag[2] === 'app');
  return miniApp(button?.[3], event.content || button?.[1], event.tags.find(([name]) => name === 'icon')?.[1], type === 'tool');
}

/* ------------------------------ chat invitation ---------------------------- */

const INVITE_LINE = /^buzz-app-v1(?::(https:\/\/\S+))?$/;

/** The chat message that brings a mini app to a chat: a title, its link, and a line this app reads. */
export function miniAppInviteText(app: MiniApp): string {
  return `🧩 ${app.title}\n${app.url}\nbuzz-app-v1${app.icon ? `:${app.icon}` : ''}`;
}

export function parseMiniAppInvite(content: string): MiniApp | undefined {
  if (content.length > 1200) return undefined;
  const lines = content.trim().split('\n');
  if (lines.length !== 3 || !lines[0].startsWith('🧩 ')) return undefined;
  const mark = INVITE_LINE.exec(lines[2]);
  return mark ? miniApp(lines[1], lines[0].slice(3), mark[1]) : undefined;
}

/* ----------------------------- messages (bridge) --------------------------- */

export type AppRequest =
  | { kind: 'app-loaded' }
  | { kind: 'sign-event' | 'sign-publish'; template: Pick<NostrEvent, 'kind' | 'content' | 'tags'> }
  | { kind: 'payment-request' }
  | { kind: 'custom-data'; text: string };

/**
 * What a mini app asked for, from a raw `message` event's data (a JSON string or an object).
 * Anything malformed, oversized or of an unknown kind is undefined.
 */
export function parseAppRequest(raw: unknown): AppRequest | undefined {
  let message: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > MAX_MESSAGE_BYTES) return undefined;
    try {
      message = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (!message || typeof message !== 'object') return undefined;
  const { scope, kind, data } = message as Record<string, unknown>;
  if (scope !== SCOPE) return undefined;
  if (kind === 'app-loaded' || kind === 'payment-request') return { kind };
  if (kind === 'custom-data') return typeof data === 'string' && data.length <= 4000 ? { kind, text: data } : undefined;
  if (kind !== 'sign-event' && kind !== 'sign-publish') return undefined;
  if (!data || typeof data !== 'object') return undefined;
  const { kind: eventKind, content, tags } = data as Record<string, unknown>;
  if (typeof eventKind !== 'number' || !Number.isInteger(eventKind) || eventKind < 0 || eventKind > 65535) return undefined;
  if (typeof content !== 'string' || content.length > MAX_MESSAGE_BYTES) return undefined;
  if (!Array.isArray(tags) || tags.length > 500) return undefined;
  if (!tags.every((tag) => Array.isArray(tag) && tag.every((value) => typeof value === 'string'))) return undefined;
  return { kind, template: { kind: eventKind, content, tags: tags as string[][] } };
}

/** A message for the mini app, in the shape its library expects. */
export const appReply = (kind: 'user-metadata' | 'nostr-event' | 'err-msg' | 'payment-response', data: unknown) => ({ kind, data, scope: SCOPE });

/**
 * Kinds a mini app may never have signed: the profile, follows, deletions, relay lists, sign-ins
 * to other services, remote signing, private message seals and wraps, and the request to vanish.
 * Also what decides where money goes: subscriptions, the ecash wallet and its tips, and media servers.
 * One wrong signature there costs the account, and no mini app needs them.
 */
const NEVER_SIGN = new Set([0, 3, 5, 13, 62, 1059, 7001, 7375, 7376, 10002, 10019, 10050, 10063, 17375, 22242, 24133, 27235]);
export const maySign = (kind: number) => !NEVER_SIGN.has(kind);

/** Whether signing this kind replaces something the user already published. */
export const replacesData = (kind: number) => (kind >= 10000 && kind < 20000) || (kind >= 30000 && kind < 40000);

/* --------------------------------- storage --------------------------------- */

const ALLOWED_KEY = 'nostr-buzz:miniapps:allowed';
const RECENT_KEY = 'nostr-buzz:miniapps:recent';
const MAX_RECENT = 8;

function read<T>(key: string, fallback: T): T {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return value && typeof value === 'object' ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is full or blocked: the choice lasts for this visit only.
  }
}

/** Origins this account lets see its public profile. */
export function isAllowed(pubkey: string, origin: string): boolean {
  const list = read<Record<string, unknown>>(ALLOWED_KEY, {})[pubkey];
  return Array.isArray(list) && list.includes(origin);
}

export function allow(pubkey: string, origin: string) {
  const all = read<Record<string, unknown>>(ALLOWED_KEY, {});
  const list = Array.isArray(all[pubkey]) ? (all[pubkey] as unknown[]).filter((value): value is string => typeof value === 'string') : [];
  if (!list.includes(origin)) write(ALLOWED_KEY, { ...all, [pubkey]: [...list, origin].slice(-200) });
}

/** Mini apps opened lately on this device, newest first. Checked again on reading. */
export function recentApps(): MiniApp[] {
  const list = read<unknown[]>(RECENT_KEY, []);
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const { url, title, icon, tool } = item as Record<string, unknown>;
    const app = miniApp(typeof url === 'string' ? url : undefined, typeof title === 'string' ? title : undefined, typeof icon === 'string' ? icon : undefined, tool === true);
    return app ? [app] : [];
  }).slice(0, MAX_RECENT);
}

export function rememberApp(app: MiniApp) {
  write(RECENT_KEY, [app, ...recentApps().filter((other) => other.url !== app.url)].slice(0, MAX_RECENT));
}
