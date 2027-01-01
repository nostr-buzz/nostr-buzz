import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';
import { shortNpub } from '@/lib/format';
import type { GroupTopic } from '@/lib/groups/topics';
import { readableMentions } from '@/lib/mentions';
import { advanceRead, covers } from '../dm/readCursor';
import type { ChatAlerts } from '@/lib/dm/chatAlerts';
import { isQuiet, type QuietHours } from '@/lib/quietHours';
import { type CallResult, type CallResults, withCallResult } from '@/lib/calls/results';
import type { ReadSession } from './dmReads';
import { type PushLanguage, say } from './words';
import type { ZapNotification } from '@/lib/social/zapNotification';

/**
 * Small IndexedDB key-value store shared by the page and the service worker.
 *
 * The service worker cannot read localStorage, so everything it needs to turn an
 * encrypted push into a notification is mirrored here by the page.
 */

/** What the service worker knows about the signed-in account. */
export interface PushState {
  /** Active account (hex pubkey). */
  me: string;
  /**
   * Hex secret key, only for nsec logins and never while the app lock is on (it would sit
   * here unencrypted). Without it, private messages only say "New message".
   */
  secret?: string;
  /**
   * With the app lock on, in place of the secret: keys (hex, by pubkey) that only tell who is
   * calling. See lib/calls/ringTag.ts.
   */
  callKeys?: Record<string, string>;
  /** The app's language when it is not English, for the words of a notification. */
  language?: PushLanguage;
  /** The user's "Notifications" setting. */
  enabled: boolean;
  /** Show message text in notifications. */
  previews: boolean;
  /** Notifications may play the system sound. */
  sound: boolean;
  /** Hours when notifications make no sound, even with `sound` on. Absent when off. */
  quiet?: QuietHours;
  buzzFromStrangers: boolean;
  /** Calls from people not in `known` don't ring. */
  silenceUnknownCallers?: boolean;
  /** Muted conversation ids. */
  muted: string[];
  /** Conversation id -> unix seconds when its timed mute ends. A muted chat without one stays muted. */
  mutedUntil?: Record<string, number>;
  /** Chats that alert in their own way: without a sound (`none`), or only for mentions. */
  alerts?: Record<string, ChatAlerts>;
  /** Conversation id -> unix seconds up to which this device has read it. Newer messages still alert. */
  read?: Record<string, number>;
  readIds?: Record<string, string[]>;
  /** Pubkeys the user blocked (NIP-51 mute list): their messages never alert. */
  blocked?: string[];
  /** Chats locked on this device: their messages only say "New message". */
  locked?: string[];
  /** Receipt signers trusted for this owner's zap pushes. Absent on older or opted-out devices. */
  zapIssuers?: string[];
  /** Public relays for social alerts, absent on older devices or when disabled. */
  socialRelays?: string[];
  /**
   * Set when mentions and replies should alert only from people the user follows: the
   * follow list. Absent means anyone who is not blocked may alert.
   */
  mentionFollows?: string[];
  /** The code in the user's invite links: whoever answers with it alerts like someone known. */
  inviteCode?: string;
  /** Pubkeys the user follows or already chats with. Others are message requests. */
  known: string[];
  /** Display info by pubkey or group id. */
  names: Record<string, { name: string; picture?: string }>;
  /** Group keys by epoch pubkey. Without the secret (app lock on), a group only says "New message". */
  groups: Record<string, { secret?: string; groupId: string; retiredAt?: number }>;
  /** group id -> members that admins muted (pubkey -> unix seconds). */
  groupMuted: Record<string, Record<string, number>>;
  /** group id -> channel start and its admins: after that only admins post. Absent on older devices. */
  groupChannels?: Record<string, { since: number; admins: string[] }>;
  /** group id -> its topics, for groups that have any. */
  groupTopics?: Record<string, GroupTopic[]>;
}

/** Enough to register this device again from the service worker. */
export interface PushRegistration {
  server: string;
  vapidKey: string;
  body: {
    token: string;
    owner: string;
    watch: string[];
    relays: string[];
    legacy: boolean;
    zapIssuers?: string[];
    /** Public receipt subscriptions only. DM/group keys belong exclusively on relays above. */
    zapRelays?: string[];
    socialRelays?: string[];
    /** Where the Android app takes calls (lib/calls/phoneApp.ts). */
    calls?: string;
  };
}

interface Schema {
  /** The last incoming call the user opened. Only its signed ciphertext is shared with the page. */
  tappedCall: NostrEvent;
  dmReadSession: ReadSession;
  state: PushState;
  registration: PushRegistration;
  /** The chat a window has open under a Nostr address (/chat/name), and whose it is. */
  openChat: { path: string; chat: string };
  /** Unread count shown on the app icon. */
  badge: number;
  /** When any push last reached this device (ms). Shown in Settings as proof that delivery works. */
  lastPush: number;
  /** When the last test notification reached this device (ms). Settings reads it to time a test call. */
  testArrived: number;
  /** Only written once the worker has presented a call-test notification. */
  callTestShown: { id?: string; at: number };
  /** Replies typed into a notification, waiting for the app to send them. */
  pendingReplies: PendingReply[];
  /** "Remind me" on messages and posts. The worker shows one when its push comes. */
  reminders: Reminder[];
}

/** A reminder the user set. Its text stays on the device: the push server only knows id and time. */
export interface Reminder {
  /** 32 random hex characters, also the push server's id for it. */
  id: string;
  /** The account that set it. */
  owner: string;
  /** The message or event id it is about, so its menu can show it. */
  target: string;
  /** When to remind, in milliseconds. */
  at: number;
  title: string;
  body: string;
  /** The app path to open. */
  url: string;
  /** The push server took it, so it comes even with the app closed. */
  remote?: boolean;
}

/** A reply written in a notification. The service worker cannot sign or send it, so the app does. */
export interface PendingReply {
  owner: string;
  /** Conversation id: the other person's pubkey or the group id. */
  room: string;
  text: string;
  /** Unix seconds it was written. */
  at: number;
}

const MAX_PENDING_REPLIES = 20;
const MAX_REPLY_LENGTH = 4000;
/** A reply nobody sent for this long is dropped: by then it would read as a new, odd message. */
const REPLY_MAX_AGE_SECONDS = 2 * 24 * 60 * 60;

/** Add a reply to the waiting list. Returns the new list. Pure: storage is the caller's job. */
export function withReply(waiting: PendingReply[] | undefined, reply: PendingReply): PendingReply[] {
  const text = reply.text.trim().slice(0, MAX_REPLY_LENGTH);
  if (!text) return waiting ?? [];
  return [...(waiting ?? []), { ...reply, text }].slice(-MAX_PENDING_REPLIES);
}

/** Split the waiting list into this account's replies to send now and what stays. Too-old replies are dropped. */
export function splitReplies(waiting: PendingReply[] | undefined, owner: string, now: number): { mine: PendingReply[]; rest: PendingReply[] } {
  const fresh = (waiting ?? []).filter(reply => reply.at > now - REPLY_MAX_AGE_SECONDS && typeof reply.text === 'string' && reply.text.trim());
  return { mine: fresh.filter(reply => reply.owner === owner), rest: fresh.filter(reply => reply.owner !== owner) };
}

/**
 * May this social push alert? Checked when the push arrives and again just before showing,
 * since the person can change settings in between.
 */
export function socialAlertAllowed(state: PushState | undefined, event: Pick<SocialPush, 'type' | 'actor' | 'owner'>): boolean {
  if (!state?.enabled || !state.socialRelays?.length || state.me !== event.owner || state.blocked?.includes(event.actor)) return false;
  // With "only from people I follow" on, a mention or reply from anyone else stays quiet.
  const fromStranger = (event.type === 'mention' || event.type === 'reply') && !!state.mentionFollows && !state.mentionFollows.includes(event.actor);
  return !fromStranger;
}

const DB_NAME = 'nostr-buzz-push';
const STORE = 'kv';

let dbPromise: Promise<IDBDatabase | undefined> | undefined;

async function openDb(): Promise<IDBDatabase | undefined> {
  dbPromise ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(undefined);
        return;
      }
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); dbPromise = undefined; };
        resolve(db);
      };
      request.onerror = () => resolve(undefined);
      request.onblocked = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
  const opening = dbPromise;
  const db = await opening;
  if (!db && opening === dbPromise) dbPromise = undefined;
  return db;
}

export async function pushGet<K extends keyof Schema>(key: K, owner?: K extends 'dmReadSession' ? string : never): Promise<Schema[K] | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(owner ? [key, owner] : key);
      request.onsuccess = () => resolve(key === 'state' ? asOfNow(request.result as Schema[K] | undefined) : request.result as Schema[K] | undefined);
      request.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/**
 * A timed mute can run out while the app is closed. The worker reads the state through here,
 * so such a chat alerts again without waiting for the app to open and rewrite the list.
 */
function withoutEndedMutes<T>(value: T): T {
  const state = value as Partial<PushState> | undefined;
  if (!state?.mutedUntil || !Array.isArray(state.muted)) return value;
  const now = Math.floor(Date.now() / 1000);
  const until = state.mutedUntil;
  return { ...state, muted: state.muted.filter(id => until[id] === undefined || until[id] > now) } as T;
}

/** The state as it holds this minute: ended mutes gone, and the sound off during the quiet hours. */
function asOfNow<T>(value: T): T {
  const state = withoutEndedMutes(value) as Partial<PushState> | undefined;
  return (state?.sound && isQuiet(state.quiet) ? { ...state, sound: false } : state) as T;
}

export async function pushSet<K extends keyof Schema>(key: K, value: Schema[K] | undefined, owner?: K extends 'dmReadSession' ? string : never): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const storageKey = owner ? [key, owner] : key;
      if (value === undefined) tx.objectStore(STORE).delete(storageKey);
      else tx.objectStore(STORE).put(value, storageKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Takes the account's secret key and the group keys out of the worker's state, keeping the rest. */
export async function forgetPushSecret(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = store.get('state');
      request.onsuccess = () => {
        const state: PushState | undefined = request.result;
        if (!state?.secret && !Object.values(state?.groups ?? {}).some((group) => group.secret)) return;
        const groups = Object.fromEntries(Object.entries(state?.groups ?? {}).map(([epoch, group]) => [epoch, { ...group, secret: undefined }]));
        store.put({ ...state, secret: undefined, groups }, 'state');
      };
      tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Apply a notification action to its active owner, cursor and badge in the same transaction. */
export async function markNotificationRead(
  owner: string, room: string, at: number, boundary: string[], messages: { at: number; envelope: string }[],
): Promise<number | undefined> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const stateRequest = store.get('state');
    const badgeRequest = store.get('badge');
    let badge: number | undefined;
    badgeRequest.onsuccess = () => {
      const state: PushState | undefined = stateRequest.result;
      if (state?.me !== owner) return;
      const current = { ...state, read: state.read ?? {} };
      const next = advanceRead(current, room, at, boundary);
      const unread = messages.filter(m => !covers(current.read[room] ?? 0, current.readIds?.[room], m.at, m.envelope));
      badge = Math.max(0, (badgeRequest.result ?? 0) - new Set(unread.map(m => m.envelope)).size);
      if (next !== current) store.put(next, 'state');
      store.put(badge, 'badge');
    };
    tx.oncomplete = () => resolve(badge);
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Could not mark notification read'));
  });
}

export interface ExactRead {
  id: string;
  retryUntil: number;
  pending: boolean;
}

export const EXACT_READ_LIMIT = 4096;
export const EXACT_READ_TTL = 3 * 86_400_000;
export const EXACT_READ_SYNC = 'nostr-buzz-exact-reads:';
export function isReceiptId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{64}$/.test(id);
}

/** Update one owner's seen set and outbox together, serialized across pages and workers. */
export async function exactReads(
  owner: string, edit?: (rows: ExactRead[]) => ExactRead[], kind: 'reactions' | 'messages' = 'reactions',
): Promise<ExactRead[]> {
  if (!isReceiptId(owner)) return [];
  const db = await openDb();
  if (!db) {
    if (edit) throw new Error('Read receipt storage is unavailable');
    return [];
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, edit ? 'readwrite' : 'readonly');
    const store = tx.objectStore(STORE);
    const key = [kind === 'messages' ? 'message-reads-v1' : 'exact-reads-v1', owner];
    const request = store.get(key);
    let result: ExactRead[] = [];
    request.onsuccess = () => {
      const stored: ExactRead[] = request.result ?? [];
      const now = Date.now();
      // The delivery window expires, but a badge must not become unread again on day four.
      let rows = stored;
      if (kind === 'messages') {
        if (stored.some(row => row.retryUntil <= now)) rows = stored.filter(row => row.retryUntil > now);
      } else if (stored.some(row => row.pending && row.retryUntil <= now)) {
        rows = stored.map(row => row.pending && row.retryUntil <= now ? { ...row, pending: false } : row);
      }
      try {
        result = edit ? edit(rows) : rows;
        if (edit && result !== stored) store.put(result, key);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Read receipt transaction failed'));
  });
}

/** Older grouped banners stored only their last envelope, so their other lines cannot be dismissed by ID. */
export function completeMessageRefs(data?: { lines?: string[]; messageRefs?: { at: number; envelope: string }[] }) {
  const refs = data?.messageRefs;
  if (!Array.isArray(refs) || !refs.length || refs.length !== data?.lines?.length ||
      !refs.every(ref => ref && isReceiptId(ref.envelope) && Number.isSafeInteger(ref.at) && ref.at > 0)) return [];
  return refs;
}

/**
 * The follow events a banner shows: several in one grouped banner, one in older banners.
 * Older follow banners had no type, but were the only social banners linking to an npub.
 */
export function followNotificationIds(notice: Pick<Notification, 'tag' | 'data'>, owner: string): string[] {
  const { data, tag } = notice;
  const prefix = `social:${owner}:`;
  if (data?.owner !== owner || !tag?.startsWith(prefix)) return [];
  if (tag === socialGroupTag({ type: 'follow', owner, id: '' })) {
    return data.socialType === 'follow' ? socialItems(data).map(item => item.id) : [];
  }
  const id = tag.slice(prefix.length);
  if (!isReceiptId(id)) return [];
  if (data.socialType === 'follow') return [id];
  if (data.socialType === undefined && typeof data.url === 'string' && data.url.startsWith('/') && nip19.NostrTypeGuard.isNPub(data.url.slice(1))) return [id];
  return [];
}

/** One like, repost or follow in a grouped notification. */
export interface SocialItem {
  id: string;
  actor: string;
}

/** How many events one grouped notification remembers. */
const SOCIAL_GROUP_LIMIT = 64;

/**
 * Likes and reposts of one note share a notification, and so do new followers, the way
 * social apps say "Ali and 4 others liked your note". Mentions and replies stay one each.
 */
export function socialGroupTag(event: Pick<SocialPush, 'type' | 'owner' | 'id' | 'target'>): string {
  if (event.type === 'follow') return `social:${event.owner}:follow`;
  if ((event.type === 'like' || event.type === 'repost') && event.target) return `social:${event.owner}:${event.type}:${event.target}`;
  return `social:${event.owner}:${event.id}`;
}

function socialItems(data: { socialItems?: unknown } | undefined): SocialItem[] {
  if (!Array.isArray(data?.socialItems)) return [];
  return data.socialItems.filter((item): item is SocialItem => isReceiptId(item?.id) && isReceiptId(item?.actor));
}

/**
 * What a grouped notification shows after `item` arrives: newest first, with what the
 * earlier notification of this tag showed. Events already read drop out of the group.
 */
export function mergeSocialGroup(prior: unknown, owner: string, type: SocialPush['type'], item: SocialItem, read: ReadonlySet<string>): SocialItem[] {
  const data = prior as { owner?: unknown; socialType?: unknown; socialItems?: unknown } | undefined;
  const items = [item];
  if (data?.owner !== owner || data.socialType !== type) return items;
  for (const earlier of socialItems(data)) {
    if (items.length >= SOCIAL_GROUP_LIMIT) break;
    if (!read.has(earlier.id) && !items.some(shown => shown.id === earlier.id)) items.push({ id: earlier.id, actor: earlier.actor });
  }
  return items;
}

const NOTE_LINK = /nostr:(?:note|nevent|naddr)1[02-9ac-hj-np-z]+/g;
const MEDIA_LINK = /https:\/\/[^\s?#]+\.(?:(png|jpe?g|gif|webp|avif)|mp4|webm|mov|m4v)(?:[?#]\S*)?(?=\s|$)/gi;

/** A public note as one short line for a notification: names for mentions, marks for pictures and videos. */
export function notePreview(text: string, nameOf: (pubkey: string) => string, max = 160): string {
  const line = readableMentions(text.slice(0, 2000), nameOf)
    .replace(NOTE_LINK, ' ')
    .replace(MEDIA_LINK, (_link, image?: string) => image ? ' 📷 ' : ' 🎬 ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = [...line];
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : line;
}

/** Only close notifications whose whole displayed content belongs to an exact read. */
export async function closeExactNotifications(registration: ServiceWorkerRegistration, owner: string, ids: ReadonlySet<string>) {
  if (!ids.size) return;
  for (const notification of (await registration.getNotifications?.()) ?? []) {
    const data = notification.data;
    if (data?.owner !== owner || data.callId) continue;
    if (data.lines?.length > 1) {
      const refs = completeMessageRefs(data);
      if (refs.length && refs.every(ref => ids.has(ref.envelope))) notification.close();
      continue;
    }
    if (followNotificationIds(notification, owner).some(id => ids.has(id)) || ids.has(data.envelope) ||
        (Array.isArray(data.receiptIds) && data.receiptIds.some((id: string) => ids.has(id)))) {
      notification.close();
    }
  }
}

/** Whether a call from this person may ring, as far as who they are goes (not mutes or blocks). */
export const mayRing = (state: Pick<PushState, 'known' | 'silenceUnknownCallers'>, peer: string) =>
  !state.silenceUnknownCallers || state.known.includes(peer);

const callResultListeners = new Set<() => void>();
const CALL_RESULTS = 'call-results';

/** Hears of results noted by this page. Those of the service worker are there on the next read. */
export function onCallResults(listener: () => void): () => void {
  callResultListeners.add(listener);
  return () => { callResultListeners.delete(listener); };
}

export async function readCallResults(owner: string): Promise<CallResults> {
  const db = await openDb();
  if (!db) return {};
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get([CALL_RESULTS, owner]);
      request.onsuccess = () => resolve(request.result ?? {});
      request.onerror = () => resolve({});
    } catch {
      resolve({});
    }
  });
}

export async function saveCallResult(owner: string, callId: string, result: CallResult): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = store.get([CALL_RESULTS, owner]);
      request.onsuccess = () => { store.put(withCallResult(request.result ?? {}, callId, result), [CALL_RESULTS, owner]); };
      tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  for (const listener of callResultListeners) listener();
}

type CallWake = { peer: string; id: string; until: number; closed: boolean; notified: boolean; answerBefore?: number; declineBefore?: number };
const memoryWake = new Map<string, CallWake[]>();

/** Serialize worker pushes and page decisions across restarts. Only short-lived metadata belongs here. */
export async function updateCallWake(owner: string, peer: string, id: string, action: 'check' | 'notify' | 'close' | 'answer' | 'consume-answer' | 'decline' | 'consume-decline', deadline = 0): Promise<boolean> {
  const now = Date.now();
  let allowed = false;
  const update = (rows: CallWake[]) => {
    const active = rows.filter(row => row.until > now);
    let row = active.find(row => row.id === id && row.peer === peer);
    allowed = !row?.closed && (action !== 'notify' || !row?.notified);
    if (action === 'consume-answer' || action === 'consume-decline') {
      const field = action === 'consume-answer' ? 'answerBefore' : 'declineBefore';
      allowed = !!row && !row.closed && (row[field] ?? 0) > now;
      if (row) {
        delete row[field];
        if (allowed && action === 'consume-decline') row.closed = true;
      }
      return active;
    }
    if (action !== 'check') {
      if (!row) { row = { id, peer, until: now + 180_000, closed: false, notified: false }; active.push(row); }
      if (action === 'close') row.closed = true;
      if (action === 'notify') row.notified = true;
      if (action === 'answer' || action === 'decline') {
        allowed &&= deadline > now && !row.answerBefore && !row.declineBefore;
        if (allowed) row[action === 'answer' ? 'answerBefore' : 'declineBefore'] = Math.min(deadline, row.until);
      }
    }
    return active.slice(-256);
  };
  const db = await openDb();
  if (db) {
    try {
      return await new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        const store = tx.objectStore(STORE);
        const key = ['call-wake', owner];
        const read = store.get(key);
        read.onsuccess = () => { const rows = update(read.result ?? []); if (action !== 'check') store.put(rows, key); };
        tx.oncomplete = () => resolve(allowed);
        tx.onerror = tx.onabort = reject;
      });
    } catch { /* Private browsing can disable persistent storage. */ }
  }
  memoryWake.set(owner, update(memoryWake.get(owner) ?? []));
  return allowed;
}

/**
 * One display per payment and account across windows and the worker. add() is unique
 * across IndexedDB transactions. Only a committed insert wins, including after restart.
 */
export async function claimZapAlert(owner: string, hash: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/i.test(owner) || !/^[0-9a-f]{64}$/i.test(hash)) return false;
  try {
    const db = await openDb();
    if (!db) return false;
    // Keep neither the wallet's payment hashes nor a list of its amounts in this store.
    const key = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(owner.toLowerCase() + '/' + hash.toLowerCase()));
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.oncomplete = () => resolve(true);
      tx.onabort = tx.onerror = () => resolve(false);
      tx.objectStore(STORE).add(1, ['zap-alert', key]);
    });
  } catch {
    return false;
  }
}

export function formatZapAlert(zap: ZapNotification, previews: boolean, actorName?: string, language?: PushLanguage) {
  const notePath = zap.targetId && /^[0-9a-f]{64}$/i.test(zap.targetId) ? '/' + nip19.noteEncode(zap.targetId) : '/social/notifications';
  const addressPath = zap.addressTarget?.path;
  const url = addressPath && /^\/naddr1[023456789acdefghjklmnpqrstuvwxyz]+$/.test(addressPath) ? addressPath : notePath;
  if (!previews) return { title: say(language, 'Zap received'), body: '', url };
  const sender = zap.anonymous ? say(language, 'Anonymous') : actorName?.trim().slice(0, 80) || (zap.actor ? shortNpub(zap.actor) : say(language, 'Someone'));
  const comment = !zap.anonymous && zap.comment.trim().replace(/\s+/g, ' ').slice(0, 160);
  const amount = `${zap.sats.toLocaleString()} ${say(language, zap.sats === 1 ? 'sat' : 'sats')}`;
  return { title: say(language, 'Zapped by {name}', { name: sender }), body: comment ? `${amount} · ${comment}` : amount, url };
}

/** Keep native clicks on the same origin, including paths parsed as authorities by URL. */
export function safeNotificationPath(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return;
  try {
    const target = new URL(value, location.origin);
    if (target.origin === location.origin && !target.pathname.startsWith('//')) {
      return target.pathname + target.search + target.hash;
    }
  } catch { /* Malformed navigation target. */ }
}

/** Messages the service worker posts to open windows. */
export type WorkerMessage = { type: 'navigate'; url: string } | { type: 'zap'; owner: string; receipt: NostrEvent }
  | { type: 'follow-alert'; owner: string; id: string }
  | { type: 'call-answer' | 'call-decline'; owner: string; callId: string }
  | { type: 'call-wake'; owner: string; envelope: NostrEvent }
  /** A test notification reached this device (`call` when it was the call-style test). */
  | { type: 'test-arrived'; call: boolean }
  /** A reply typed into a notification is waiting in `pendingReplies`. */
  | { type: 'reply-waiting' }
  /** The worker showed this reminder and took it off the list. */
  | { type: 'reminder-shown'; id: string };

/** Body of a push message from the nostr.buzz push server. */
export type PushPayload =
  | DeclarativePush
  | SocialPush
  /** `silent`: sent quietly. */
  | { t: 'e'; e: unknown; silent?: 1 }
  | { t: 'r'; id: string; r: string[]; silent?: 1 }
  | { t: 't'; c?: 1; id?: string }
  /** A reminder's time came: the worker shows the one with this id. */
  | { t: 'm'; i: string };

/**
 * Declarative Web Push (Safari): a ready-made notification the system shows by itself if
 * the worker does not show one in time. The ordinary payload travels in `data`.
 */
export interface DeclarativePush {
  web_push: 8030;
  notification?: { data?: unknown };
  t?: undefined;
}

export interface SocialPush {
  t: 's';
  type: 'like' | 'follow' | 'mention' | 'reply' | 'repost';
  owner: string;
  actor: string;
  id: string;
  at: number;
  target?: string;
  /** The start of a reply or mention (public text), when the server sent it. */
  text?: string;
}

/** Standard base64url -> bytes, for the VAPID application server key. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
