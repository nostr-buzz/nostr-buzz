/// <reference lib="webworker" />
/**
 * nostr.buzz service worker.
 *
 * Receives Web Push messages from the push server (an encrypted gift wrap, or a pointer to
 * one), decrypts them on the device and shows a WhatsApp-style notification. Nothing readable
 * ever leaves the device.
 */
import { type NostrEvent, NSecSigner } from '@nostrify/nostrify';
import { nip04, nip19, verifyEvent } from 'nostr-tools';

import {
  chatEffect,
  conversationIdFromParticipants,
  conversationRoute,
  effectMark,
  effectPicture,
  EFFECT_PICTURES,
  effectShout,
  getParticipants,
  isBuzz,
  MAX_GROUP_PARTICIPANTS,
  messagePreview,
  opensOneOf,
} from '@/lib/dm/conversation';
import { ROOM_CALL_KIND, ROOM_RING_SECONDS } from '@/lib/calls/roomKeys';
import { roomCallPeer, freshRoomCall, parseRoomCall, CALL_OFFER_KIND, CALL_SIGNAL_KIND, isVideoCall, parseCallOffer, parseCallSignal, RING_SECONDS } from '@/lib/calls/protocol';
import { decodeBasicEmoji } from '@/lib/dm/emoji';
import { isExpired } from '@/lib/dm/disappearing';
import { recoveryNote, RECOVERY_PREVIEW } from '@/lib/dm/recoveryNote';
import { answersInvite, INVITE_ANSWER, isInviteAnswer } from '@/lib/dm/inviteAnswer';
import { unwrapGiftWrap } from '@/lib/dm/nip17';
import { DM_KIND, type Rumor } from '@/lib/dm/types';
import { shortNpub } from '@/lib/format';
import { invitedGame, parseGameInvite } from '@/lib/games/combs';
import { channelHides, fromHex, isGroupJoin } from '@/lib/groups/groups';
import { GENERAL, splitRoom, topicFor, topicRoom, topicSearch } from '@/lib/groups/topics';
import { mentionsPubkey, readableMentions } from '@/lib/mentions';
import { covers } from '@/lib/dm/readCursor';
import { dmReactionReadId } from '@/lib/dm/reactionReadId';
import { isSilentMessage } from '@/lib/dm/silent';
import { openRing } from '@/lib/calls/ringTag';
import { exactIds, flushExactReads, queueMessageReads, roomReference, storedReadSession, suppressReadNotification, syncReadMarks, type MessageAlertRef } from '@/lib/push/dmReads';
import { notificationIcon, readyNotificationIcon, settleNotificationIcons } from '@/lib/push/notificationIcons';
import { base64UrlToBytes, claimZapAlert, closeExactNotifications, completeMessageRefs, exactReads, EXACT_READ_SYNC, EXACT_READ_TTL, mayRing, saveCallResult, updateCallWake, formatZapAlert, markNotificationRead, mergeSocialGroup, notePreview, pushGet, type PushPayload, pushSet, type PushState, safeNotificationPath, socialAlertAllowed, socialGroupTag, type SocialItem, type SocialPush, withReply, type WorkerMessage } from '@/lib/push/store';
import { normalizeRelayUrl, sanitizeUrl } from '@/lib/sanitize';
import { parseZapNotification } from '@/lib/social/zapNotification';
import { type PushLanguage, say } from '@/lib/push/words';
import { serveMobilePairing, stopPairingSession } from '@/lib/wallet/sparkPairingWorker';

/** What a game invite says in its notification: each game by its own name. */
const GAME_INVITES: Record<ReturnType<typeof invitedGame>, string> = {
  combs: '🐝 Invited you to play Combs',
  chess: '♟️ Invited you to play chess',
  backgammon: '🎲 Invited you to play backgammon',
  hokm: '🃏 Invited you to play Hokm',
};

declare const self: ServiceWorkerGlobalScope;

const ICON = '/icons/icon-192.png';
/** White-on-transparent mark Android shows in the status bar. */
const BADGE = '/icons/badge-96.png';
const HEX64 = /^[0-9a-f]{64}$/;
/** Pushes can be delayed while a phone sleeps; older messages are not news any more. */
const MAX_AGE_SECONDS = 30 * 60;
/** Matches the receipt catch-up window on the push server. */
const ZAP_MAX_AGE_SECONDS = 5 * 60;
const BUZZ_VIBRATION = [120, 60, 120, 60, 120, 60, 300];
/** Fuse ticks, then the blast (the same pattern as in the app). */
const BOMB_VIBRATION = [25, 175, 25, 175, 25, 175, 25, 175, 25, 275, 700, 90, 220, 70, 120];
const CALL_VIBRATION = [500, 250, 500, 250, 500, 250, 500, 250, 500];
/** Buttons on an incoming call notification (where the system shows them). */
const callActions = (language: PushLanguage | undefined, canDecline = false) => [
  { action: 'accept-call', title: say(language, 'Answer') },
  canDecline ? { action: 'decline-call', title: say(language, 'Decline') } : { action: 'dismiss', title: say(language, 'Dismiss') },
];
/** On a message notification (where the system shows buttons): read it without opening the app. */
// "Reply" opens a text field in the notification where the system has one (Android, Windows,
// ChromeOS). Elsewhere it is an ordinary button that opens the chat.
const messageActions = (language: PushLanguage | undefined) => [
  { action: 'reply', type: 'text', title: say(language, 'Reply'), placeholder: say(language, 'Message') },
  { action: 'mark-read', title: say(language, 'Mark as read') },
];
/** A call notification alerts again this often, like a phone that keeps ringing. */
const RING_REPEAT_MS = 6000;
const RING_REPEATS = 3;
/**
 * How long a notification may wait for things it can do without. A ringing call takes a
 * picture only if it is already on the device; a message waits a moment for one.
 */
const CALL_PICTURE_MS = 120;
const PICTURE_MS = 600;
/** The app's own icons are stored on the device; this only covers the very first notification. */
const APP_ICON_MS = 300;
/** Reactions can be withdrawn if their exact read check finishes after this budget. */
const READ_CHECK_MS = 1200;
/** Work that may finish after its notification is on screen. */
const BACKGROUND_MS = 10_000;

/** Notification options browsers support but TypeScript's DOM lib doesn't list. */
interface RichNotificationOptions extends NotificationOptions {
  actions?: { action: string; title: string; type?: string; placeholder?: string }[];
  renotify?: boolean;
  vibrate?: number[];
  timestamp?: number;
}

interface NotificationData {
  owner?: string;
  socialType?: SocialPush['type'];
  at?: number;
  envelope?: string;
  receiptIds?: string[];
  url: string;
  lines: string[];
  /** Known envelopes for the displayed lines, in order. Older banners knew only the last one. */
  messageRefs?: { at: number; envelope: string }[];
  roomCall?: boolean;
  encryptedInvite?: NostrEvent;
  /** Set on "incoming call" notifications, so a later hang-up can find them. */
  callId?: string;
  callPeer?: string;
  /** Likes of one note, reposts of one note, or new followers shown together, newest first. */
  socialItems?: SocialItem[];
  /** When a social notification last made a sound (ms). */
  alertedAt?: number;
  /** Messages counted in the plain "New message" notification. */
  count?: number;
}

/** Without the key on this device, messages share one plain notification that counts them. */
const PLAIN_MESSAGE_TAG = 'nostr-buzz-message';

function notificationPeer(data: NotificationData | undefined, notification: Notification): string {
  // Earlier builds used the conversation itself as the incoming call's notification tag.
  return data?.callPeer ?? notification.tag;
}

async function findRingingNotification(owner: string, peer: string, id: string): Promise<Notification | undefined> {
  return ((await self.registration.getNotifications?.()) ?? []).find(notification => {
    const data = notification.data as NotificationData | undefined;
    return data?.owner === owner && data.callId === id && notificationPeer(data, notification) === peer;
  });
}

let turn: Promise<unknown> = Promise.resolve();
/** Run `work` after the work queued before it, one at a time. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = turn.then(work, work);
  turn = run.catch(() => undefined);
  return run;
}

interface MessageLine {
  at: number;
  envelope: string;
  line: string;
}

/** What to show for one push. `undefined` means "nothing". */
interface Alert {
  tag: string;
  /** From a locked chat: says only "New message". */
  locked?: boolean;
  title: string;
  line?: string;
  url: string;
  icon?: string;
  buzz?: boolean;
  /** A bomb: a buzz with its own vibration. */
  bomb?: boolean;
  at?: number;
  /** Play the system sound. */
  sound?: boolean;
  /** The sender chose no sound. */
  hushed?: boolean;
  /** An incoming call: stays on screen until answered or dismissed. */
  callId?: string;
  /** Deadline for a live call invite. */
  ringUntil?: number;
  encryptedInvite?: NostrEvent;
  /** Replace what is shown without alerting again (a call that was not answered). */
  quietUpdate?: boolean;
  missedCallId?: string;
  receiptIds?: string[];
}

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('sync', event => {
  const sync = event as ExtendableEvent & { tag: string };
  if (!sync.tag.startsWith(EXACT_READ_SYNC)) return;
  const owner = sync.tag.slice(EXACT_READ_SYNC.length);
  if (!HEX64.test(owner)) return;
  sync.waitUntil((async () => {
    const signal = AbortSignal.timeout(20_000);
    let more = true;
    while (more) {
      signal.throwIfAborted();
      if ((await pushGet('state'))?.me !== owner) return;
      const session = await storedReadSession(owner);
      if (!session || session.expires <= Date.now()) return;
      more = await flushExactReads(session, signal);
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([
    self.clients.claim(),
    // Keep the app's own icons on the device so a notification needs no network for them.
    pictures(undefined, 0, 5000),
    ...Object.values(EFFECT_PICTURES).map(picture => notificationIcon(picture, 5000, true)),
    // Earlier versions could leave a status banner in Notification Center.
    self.registration.getNotifications({ tag: 'nostr-buzz-quiet' })
      .then(items => items.filter(item => item.tag === 'nostr-buzz-quiet').forEach(item => item.close())).catch(() => undefined),
  ]));
});

self.addEventListener('message', (event) => {
  const source = event.source;
  if (!source || !('url' in source) || source.type !== 'window' || new URL(source.url).origin !== self.location.origin) return;
  if (event.data?.type === 'save-app') event.waitUntil(saveOpenApp().catch(() => undefined));
  if (event.data?.type === 'stop-spark-pairing') stopPairingSession(event.data.id);
  if (event.data?.type === 'spark-pairing' && event.ports[0]) {
    const inBackground = async () => {
      const owner = await self.clients.get(source.id);
      return owner?.type === 'window' && (owner as WindowClient).visibilityState === 'hidden';
    };
    event.waitUntil(serveMobilePairing(event.data, event.ports[0], inBackground).catch(() => undefined));
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // Always ask the network for the app's HTML, so a reload after a deploy gets the new
  // version instead of a copy the browser cached a few minutes ago. With no network, the
  // last copy opens the app anyway.
  if (request.mode === 'navigate') {
    event.respondWith(openPage(request, event));
    return;
  }
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('range')) return;
  if (url.pathname.startsWith('/assets/')) event.respondWith(appFile(request, event));
  else if (BRAND_FILES.includes(url.pathname)) event.respondWith(brandFile(request, event));
});

/* ------------------------------ offline app ------------------------------ */

/** The app's own files. Their names change with their content, so a saved copy never goes stale. */
const ASSET_CACHE = 'nostr-buzz-assets-v1';
/** The last HTML page the app was opened from, for opening it with no network. */
const SHELL_CACHE = 'nostr-buzz-shell-v1';
const SHELL_KEY = '/';
/** Saved app files kept before the oldest go, beyond those the current version uses. */
const ASSET_LIMIT = 400;
/** Pictures the app draws itself (the logo): kept with the page, refreshed while shown. */
const BRAND_FILES = ['/bee.png', '/favicon.png'];

async function openPage(request: Request, event: FetchEvent): Promise<Response> {
  try {
    const response = await fetch(request, { cache: 'no-cache' });
    if (isAppPage(request, response)) event.waitUntil(keepShell(response.clone()).catch(() => undefined));
    return response;
  } catch (error) {
    const saved = await fetch(request).catch(() => undefined)
      ?? await caches.match(SHELL_KEY, { cacheName: SHELL_CACHE }).catch(() => undefined);
    if (saved) return saved;
    throw error;
  }
}

/** Every address of the app is served the same page (a 404 for deep links on GitHub Pages). */
function isAppPage(request: Request, response: Response): boolean {
  const url = new URL(request.url);
  return url.origin === self.location.origin
    && !url.pathname.endsWith('.html')
    && (response.ok || response.status === 404)
    && (response.headers.get('content-type') ?? '').includes('text/html');
}

async function keepShell(response: Response): Promise<void> {
  const html = await response.text();
  const cache = await caches.open(SHELL_CACHE);
  const before = await cache.match(SHELL_KEY);
  if (before && (await before.text()) === html) return;
  await cache.put(SHELL_KEY, new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
  // A new version: the files it starts with are saved as the page loads them. Make room.
  await trimAssets(filesOf(html));
}

async function brandFile(request: Request, event: FetchEvent): Promise<Response> {
  const cache = await caches.open(SHELL_CACHE);
  const fresh = fetch(request).then((response) => {
    if (response.ok) event.waitUntil(cache.put(request, response.clone()).catch(() => undefined));
    return response;
  });
  const saved = await cache.match(request, { ignoreVary: true });
  if (saved) {
    event.waitUntil(fresh.catch(() => undefined));
    return saved;
  }
  return fresh;
}

async function appFile(request: Request, event: FetchEvent): Promise<Response> {
  const cache = await caches.open(ASSET_CACHE);
  const saved = await cache.match(request, { ignoreVary: true });
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok && response.type === 'basic') event.waitUntil(cache.put(request, response.clone()).catch(() => undefined));
  return response;
}

/** The app files an HTML page starts with. */
function filesOf(html: string): Set<string> {
  return new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)].map(([, path]) => new URL(path, self.location.origin).href));
}

/** Drops the oldest saved files past the limit, never one the current version starts with. */
async function trimAssets(keep: Set<string>): Promise<void> {
  const cache = await caches.open(ASSET_CACHE);
  const saved = await cache.keys();
  let extra = saved.length - ASSET_LIMIT;
  for (const request of saved) {
    if (extra <= 0) break;
    if (keep.has(request.url)) continue;
    await cache.delete(request);
    extra--;
  }
}

let saving: Promise<void> | undefined;

/**
 * A page that loaded before this worker took over (a first visit, or an update of the worker)
 * was not seen by it. When the page asks, save it and its files (mostly from the browser's own
 * cache), so the app opens offline from the next launch on. Asked twice, it saves once.
 */
function saveOpenApp(): Promise<void> {
  saving ??= saveMissing().finally(() => {
    saving = undefined;
  });
  return saving;
}

async function saveMissing(): Promise<void> {
  const shell = await caches.open(SHELL_CACHE);
  let page = await shell.match(SHELL_KEY);
  if (!page) {
    const response = await fetch(SHELL_KEY, { cache: 'no-cache' });
    if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
      page = response;
      await keepShell(response.clone());
    }
  }
  if (page) {
    // The OS may have suspended a previous install after HTML was saved but before its
    // scripts were. Repair only missing immutable files, keeping bandwidth for calls.
    const missing = filesOf(await page.text());
    const files = await caches.open(ASSET_CACHE);
    for (const request of await files.keys()) missing.delete(request.url);
    const urls = [...missing];
    const batchSize = 4;
    for (let start = 0; start < urls.length; start += batchSize) {
      await Promise.all(urls.slice(start, start + batchSize).map(async url => {
        const file = await fetch(url, { priority: 'low' }).catch(() => undefined);
        if (file?.ok) await files.put(url, file);
      }));
    }
  }
  // Kept even before they are shown: the logo of a section first opened offline.
  for (const path of BRAND_FILES) {
    if (await shell.match(path)) continue;
    const file = await fetch(path).catch(() => undefined);
    if (file?.ok) await shell.put(path, file);
  }
}

self.addEventListener('push', (event) => {
  const shownBefore = notificationsShown;
  event.waitUntil(
    onPush(event).catch((error: unknown) => {
      console.debug('Push handling failed', error);
    }).then(async () => {
      // A declarative push shows its plain "Incoming call" unless this worker showed
      // something. When the worker decided to stay quiet (a blocked or muted caller, a call
      // already over), show nothing audible and take it straight down again.
      if (isDeclarative(event) && notificationsShown === shownBefore) await showNothing();
    }).catch(() => undefined).then(() => settleBackground()),
  );
});

/** Counts notifications shown by this worker, to tell "handled quietly" from "showed one". */
let notificationsShown = 0;
// The phone apps' windows have no notifications of the web's own, and no push comes here then.
const nativeShowNotification = self.registration.showNotification?.bind(self.registration);
if (nativeShowNotification) {
  self.registration.showNotification = (title, options) => {
    notificationsShown++;
    return nativeShowNotification(title, options);
  };
}

function isDeclarative(event: PushEvent): boolean {
  try {
    return (event.data?.json() as { web_push?: unknown } | undefined)?.web_push === 8030;
  } catch {
    return false;
  }
}

async function showNothing(): Promise<void> {
  const tag = 'nostr-buzz-quiet';
  await nativeShowNotification('nostr.buzz', { tag, silent: true, ...await pictures(undefined, 0) });
  for (const shown of await self.registration.getNotifications({ tag })) shown.close();
}

/** A practice ring: looks, sounds and stays like an incoming call, then goes away by itself. */
async function showTestCall(id?: string): Promise<void> {
  const tag = id ? `nostr-buzz-test-call:${id}` : 'nostr-buzz-test-call';
  const state = await pushGet('state');
  const sound = state?.sound !== false;
  const options: RichNotificationOptions = {
    body: say(state?.language, '📞 Test call notification'),
    ...await pictures(undefined, 0),
    tag,
    renotify: true,
    silent: !sound,
    requireInteraction: true,
    actions: [{ action: 'dismiss', title: say(state?.language, 'Dismiss') }],
    data: { url: '/settings', lines: [] } satisfies NotificationData,
    ...(sound ? { vibrate: CALL_VIBRATION } : {}),
  };
  await self.registration.showNotification('nostr.buzz', options);
  await pushSet('callTestShown', { id, at: Date.now() });
  await notifyTestArrival(true);
  await new Promise(resolve => setTimeout(resolve, 15_000));
  for (const shown of await self.registration.getNotifications({ tag })) shown.close();
}

const background = new Set<Promise<unknown>>();
/** Let late work (a read check, a picture download) finish after the notification is shown. */
function later(work: Promise<unknown>): void {
  const safe = work.catch(() => undefined);
  background.add(safe);
  void safe.finally(() => background.delete(safe));
}

async function settleBackground(): Promise<void> {
  await Promise.race([
    Promise.allSettled([...background, settleNotificationIcons()]),
    new Promise(resolve => setTimeout(resolve, BACKGROUND_MS)),
  ]);
}

/**
 * The icon and badge for a notification, as bytes the browser needs no network to show.
 * `remote` is a sender's picture; it is used only when it is ready within `budgetMs`.
 */
async function pictures(remote: string | undefined, budgetMs: number, appBudgetMs = APP_ICON_MS): Promise<{ icon: string; badge: string }> {
  const [app, badge, picture] = await Promise.all([
    notificationIcon(ICON, appBudgetMs, true),
    notificationIcon(BADGE, appBudgetMs, true),
    notificationIcon(remote, budgetMs),
  ]);
  return { icon: picture ?? app ?? ICON, badge: badge ?? BADGE };
}

async function notifyTestArrival(call: boolean): Promise<void> {
  // Retain the receipt read by older Settings pages.
  await pushSet('testArrived', Date.now());
  for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
    client.postMessage({ type: 'test-arrived', call } satisfies WorkerMessage);
  }
}

async function onPush(event: PushEvent): Promise<void> {
  let payload: PushPayload | undefined;
  try {
    payload = event.data?.json() as PushPayload | undefined;
  } catch {
    payload = undefined;
  }
  if (!payload || typeof payload !== 'object') return;
  // Proof for Settings that pushes reach this device at all.
  void pushSet('lastPush', Date.now());
  // A declarative push carries the ordinary payload inside its ready-made notification.
  if ('web_push' in payload) {
    payload = payload.notification?.data as PushPayload | undefined;
    if (!payload || typeof payload !== 'object' || 'web_push' in payload) return;
  }

  if (payload.t === 't') {
    if (payload.c === 1) return showTestCall(payload.id);
    const language = (await pushGet('state'))?.language;
    await self.registration.showNotification(say(language, 'Notifications work 🐝'), {
      body: say(language, 'You will get messages here, even with the app closed.'),
      ...await pictures(undefined, 0),
      tag: 'nostr-buzz-test',
      data: { url: '/settings', lines: [] } satisfies NotificationData,
    });
    await notifyTestArrival(false);
    return;
  }

  // A reminder the user set: always shown, it was asked for.
  if (payload.t === 'm') return showReminder(payload.i);

  const state = await pushGet('state');
  if (!state?.enabled) return;
  if (payload.t === 's') return deliverSocial(payload, state);
  const inline = payload.t === 'e' ? parseEvent(payload.e) : undefined;
  if (inline?.kind === 9735) return deliverZap(inline, state.me);

  const nostrEvent = inline ?? (payload.t === 'r' ? await fetchEvent(payload.id, payload.r) : undefined);
  if (nostrEvent?.kind === 9735) return deliverZap(nostrEvent, state.me);
  if (!nostrEvent || !verifyEvent(nostrEvent)) return;

  const alert = hideLocked(await buildAlert(nostrEvent, state), state);
  if (!alert) return;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const focused = windows.find(client => client.visibilityState === 'visible' && client.focused);
  if (focused && alert.encryptedInvite) {
    if (await passCallToWindow(focused, state.me, alert.encryptedInvite)) return;
  } else if (focused && (alert.locked || alert.callId || alert.quietUpdate || (!alert.receiptIds && await showsChat(focused.url, alert.url)))) return;
  const ref: MessageAlertRef = { owner: state.me, envelope: nostrEvent.id,
    room: alert.at && !alert.receiptIds ? alert.tag : undefined, at: alert.at, receiptIds: alert.receiptIds };
  // Where the message can't be read here, the sender's app told the server it was sent quietly.
  const hushed = alert.hushed || (alert.tag === PLAIN_MESSAGE_TAG && (payload.t === 'e' || payload.t === 'r') && payload.silent === 1);
  await showAlert({ ...alert, sound: state.sound !== false && !hushed }, ref);
}

/** Whether a window has this chat open, by its own path or under the person's Nostr address. */
async function showsChat(address: string, target: string): Promise<boolean> {
  // Another topic of the same group counts: the bar above the messages shows what is new there.
  const [url] = target.split('?');
  const { pathname } = new URL(address);
  if (pathname === url) return true;
  const open = await pushGet('openChat');
  return !!open && open.path === pathname && conversationRoute(open.chat) === url;
}

/** A visible window can still be starting up. Fall back to a system notification until it can handle calls. */
/**
 * Shows a reminder with the words the app saved for it, and takes it off the list. An id
 * this device no longer has (removed while offline) shows nothing.
 */
async function showReminder(id: unknown): Promise<void> {
  const list = await pushGet('reminders') ?? [];
  const reminder = typeof id === 'string' ? list.find(item => item.id === id) : undefined;
  if (!reminder) return showNothing();
  await pushSet('reminders', list.length > 1 ? list.filter(item => item.id !== reminder.id) : undefined);
  const state = await pushGet('state');
  const locked = !!state?.locked && opensOneOf(reminder.url, state.locked, state.me);
  await self.registration.showNotification(locked ? say(state?.language, 'Reminder') : reminder.title, {
    // "Hide message text" also hides what a reminder is about.
    body: locked || state?.previews === false ? '' : reminder.body,
    ...await pictures(undefined, 0),
    tag: `reminder:${reminder.id}`,
    silent: state?.sound === false,
    data: { url: safeNotificationPath(reminder.url) ?? '/', lines: [] } satisfies NotificationData,
  });
  for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
    client.postMessage({ type: 'reminder-shown', id: reminder.id } satisfies WorkerMessage);
  }
}

function passCallToWindow(client: WindowClient, owner: string, envelope: NostrEvent): Promise<boolean> {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = (handled: boolean) => { clearTimeout(timer); channel.port1.close(); resolve(handled); };
    const timer = setTimeout(() => finish(false), 250);
    channel.port1.onmessage = event => finish(event.data === true);
    try {
      client.postMessage({ type: 'call-wake', owner, envelope } satisfies WorkerMessage, [channel.port2]);
    } catch { finish(false); }
  });
}

function verifiedZap(receipt: NostrEvent, owner: string, state: PushState | undefined) {
  const now = nowSeconds();
  if (!state?.enabled || state.me !== owner || !state.zapIssuers?.length ||
    !Number.isSafeInteger(receipt.created_at) || receipt.created_at < now - ZAP_MAX_AGE_SECONDS || receipt.created_at > now + 60) return;
  return parseZapNotification(receipt, owner, state.zapIssuers, new Set([...(state.blocked ?? []), owner]));
}

/**
 * Notification titles by kind of social activity: with the person's name, and without;
 * then, for kinds that group, with several people.
 */
const SOCIAL_TITLES: Record<SocialPush['type'], readonly [string, string, string?, string?]> = {
  like: ['Liked by {name}', 'New like', 'Liked by {name} and {count} more', '{count} new likes'],
  follow: ['Followed by {name}', 'New follower', 'Followed by {name} and {count} more', '{count} new followers'],
  mention: ['Mentioned by {name}', 'New mention'],
  reply: ['Reply from {name}', 'New reply'],
  repost: ['Reposted by {name}', 'New repost', 'Reposted by {name} and {count} more', '{count} new reposts'],
};
/** A grouped notification sounds again after this long. Sooner, news only updates it quietly. */
const SOCIAL_REALERT_MS = 15 * 60_000;

async function deliverSocial(event: SocialPush, state: PushState): Promise<void> {
  const like = event.type === 'like';
  const tracksReads = like || event.type === 'follow';
  // A like or a repost points at the owner's note; a mention or a reply is itself the note to open.
  const needsTarget = like || event.type === 'repost';
  if (!SOCIAL_TITLES[event.type] || typeof event.actor !== 'string' || !HEX64.test(event.actor) ||
      typeof event.id !== 'string' || !HEX64.test(event.id) || event.actor === event.owner ||
      !Number.isSafeInteger(event.at) || event.at < nowSeconds() - 300 || event.at > nowSeconds() + 60 ||
      (needsTarget && (typeof event.target !== 'string' || !HEX64.test(event.target)))) return;
  if (!socialAlertAllowed(state, event)) return;
  const actor = state.previews ? await publicActor(event.actor, state) : undefined;
  // The signed reaction or contact-list ID is shared by the feed and push delivery.
  const ref = { owner: event.owner, envelope: event.id };
  const shown = gate();
  try {
    if (tracksReads && await readWithinBudget(ref, shown.opened)) return;
    await showSocial(event, tracksReads, actor, ref);
  } finally {
    shown.open(false);
  }
}

async function showSocial(event: SocialPush, tracksReads: boolean, actor: Awaited<ReturnType<typeof publicActor>> | undefined, ref: MessageAlertRef): Promise<void> {
  const latest = await pushGet('state');
  if (!latest || !socialAlertAllowed(latest, event)) return;
  const picture = pictures(latest.previews ? actor?.picture : undefined, PICTURE_MS);
  const [named, plain, namedMany, plainMany] = SOCIAL_TITLES[event.type];
  const tag = socialGroupTag(event);
  // Read what is on screen and replace it in one turn, so two likes at once both count.
  await inTurn(async () => {
    const prior = namedMany ? (await self.registration.getNotifications({ tag }))
      .map(shown => shown.data as NotificationData | undefined).find(data => data?.owner === event.owner) : undefined;
    const read = prior && tracksReads ? new Set((await exactReads(event.owner).catch(() => [])).map(row => row.id)) : new Set<string>();
    const items = mergeSocialGroup(prior, event.owner, event.type, { id: event.id, actor: event.actor }, read);
    const others = new Set(items.map(item => item.actor)).size - 1;
    const title = latest.previews && actor
      ? say(latest.language, others > 0 && namedMany ? namedMany : named, { name: actor.name, count: String(others) })
      : say(latest.language, others > 0 && plainMany ? plainMany : plain, { count: String(others + 1) });
    const text = latest.previews && typeof event.text === 'string' ? notePreview(event.text, pubkey => nameOf(latest, pubkey)) : '';
    const url = event.type === 'follow' ? (others > 0 ? '/social/notifications' : '/' + nip19.npubEncode(event.actor))
      : '/' + nip19.noteEncode(event.type === 'mention' || event.type === 'reply' ? event.id : event.target ?? event.id);
    const alertedAt = typeof prior?.alertedAt === 'number' ? prior.alertedAt : 0;
    const quiet = Date.now() - alertedAt < SOCIAL_REALERT_MS;
    const options: RichNotificationOptions = {
      ...(text && { body: text }),
      ...await picture,
      tag,
      renotify: !quiet,
      silent: quiet || !latest.sound,
      timestamp: event.at * 1000,
      data: { url, lines: [], owner: event.owner, socialType: event.type, alertedAt: quiet ? alertedAt : Date.now(),
        ...(namedMany && { socialItems: items }),
        ...(tracksReads && { receiptIds: items.map(item => item.id) }) } satisfies NotificationData,
    };
    await self.registration.showNotification(title, options);
  });
  if (tracksReads && await suppressReadNotification(self.registration, ref, true)) return;
  if (event.type === 'follow') {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) if (client.visibilityState === 'visible' && client.focused) {
      client.postMessage({ type: 'follow-alert', owner: event.owner, id: event.id } satisfies WorkerMessage);
    }
  }
}

async function deliverZap(receipt: NostrEvent, owner: string): Promise<void> {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // A pointer fetch or a window lookup can outlive a change of account or settings.
  const state = await pushGet('state');
  const zap = verifiedZap(receipt, owner, state);
  if (!zap || !state) return;
  const focused = windows.find(client => client.focused && client.visibilityState === 'visible');
  if (focused) {
    focused.postMessage({ type: 'zap', owner, receipt } satisfies WorkerMessage);
  }
  if (!await claimZapAlert(owner, zap.paymentHash)) return;
  const profile = state.previews && !zap.anonymous ? await publicActor(zap.actor, state) : undefined;
  const latest = await pushGet('state');
  if (!latest || !verifiedZap(receipt, owner, latest)) return;
  const { title, body, url } = formatZapAlert(zap, latest.previews, profile?.name, latest.language);
  await self.registration.showNotification(title, {
    body, ...await pictures(latest.previews ? profile?.picture : undefined, PICTURE_MS), silent: latest.sound !== true,
    tag: 'zap:' + owner + ':' + zap.paymentHash,
    data: { url, lines: [] } satisfies NotificationData,
  });
}

/* --------------------------------- decoding -------------------------------- */

function parseEvent(value: unknown): NostrEvent | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const event = value as Partial<NostrEvent>;
  if (
    typeof event.id !== 'string' ||
    typeof event.pubkey !== 'string' ||
    typeof event.sig !== 'string' ||
    typeof event.content !== 'string' ||
    typeof event.kind !== 'number' ||
    typeof event.created_at !== 'number' ||
    !Array.isArray(event.tags) ||
    !event.tags.every((tag) => Array.isArray(tag) && tag.every((item) => typeof item === 'string'))
  ) {
    return undefined;
  }
  return event as NostrEvent;
}

/**
 * Events too big for a push payload are fetched from the relays that had them.
 * Several are asked because some only serve gift wraps after a login.
 */
async function fetchEvent(id: string, relays: string[]): Promise<NostrEvent | undefined> {
  if (!HEX64.test(id) || !Array.isArray(relays)) return undefined;
  const urls = relays.map((relay) => normalizeRelayUrl(String(relay))).filter((relay): relay is string => !!relay?.startsWith('wss://'));
  // Ask them together: one silent relay must not hold the message back for its whole timeout.
  return Promise.any(urls.slice(0, 3).map(async (url) => {
    const event = await fetchEventFrom(url, { ids: [id] }, event => event.id === id, 5000);
    if (!event) throw new Error('Not on this relay');
    return event;
  })).catch(() => undefined);
}

function fetchEventFrom(url: string, filter: { ids: string[] } | { kinds: number[]; authors: string[] },
  matches: (event: NostrEvent) => boolean, timeout: number): Promise<NostrEvent | undefined> {
  return new Promise((resolve) => {
    let socket: WebSocket | undefined;
    const finish = (event?: NostrEvent) => {
      clearTimeout(timer);
      try {
        socket?.close();
      } catch {
        // Already closed.
      }
      resolve(event);
    };
    const timer = setTimeout(() => finish(), timeout);
    try {
      socket = new WebSocket(url);
      socket.onopen = () => socket?.send(JSON.stringify(['REQ', 'push', { ...filter, limit: 1 }]));
      socket.onerror = () => finish();
      socket.onclose = () => finish();
      socket.onmessage = (message) => {
        try {
          const data: unknown = JSON.parse(String(message.data));
          if (!Array.isArray(data) || data[1] !== 'push') return;
          if (data[0] === 'EOSE' || data[0] === 'CLOSED') finish();
          if (data[0] !== 'EVENT') return;
          const event = parseEvent(data[2]);
          if (event && matches(event)) finish(event);
        } catch {
          finish();
        }
      };
    } catch {
      finish();
    }
  });
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Resolve a new sender using a signed public profile, with a short deadline for the lock screen. */
async function publicActor(pubkey: string, state: PushState) {
  const fallback = shortNpub(pubkey);
  const known = state.names?.[pubkey];
  if (known?.name && known.name !== fallback) return { name: known.name.trim().slice(0, 80), picture: sanitizeUrl(known.picture) };
  const relays = state.socialRelays ?? (await pushGet('registration'))?.body.zapRelays ?? [];
  const relay = relays.find(url => url === 'wss://relay.primal.net/') ?? relays.find(url => url.startsWith('wss://'));
  const profile = relay && await fetchEventFrom(relay, { kinds: [0], authors: [pubkey] },
    e => e.kind === 0 && e.pubkey === pubkey && e.content.length <= 16_384 && verifyEvent(e), 1500);
  if (profile) {
    try {
      const m = JSON.parse(profile.content);
      const name = [m?.display_name, m?.name].find(s => typeof s === 'string' && s.trim());
      if (typeof name === 'string') return { name: name.trim().slice(0, 80), picture: sanitizeUrl(m.picture) };
    } catch { /* A malformed profile still has an addressable public key. */ }
  }
  return { name: fallback, picture: sanitizeUrl(known?.picture) };
}

function nameOf(state: PushState, pubkey: string): string {
  return state.names[pubkey]?.name || shortNpub(pubkey);
}

function pictureOf(state: PushState, key: string): string | undefined {
  return sanitizeUrl(state.names[key]?.picture);
}

async function buildAlert(event: NostrEvent, state: PushState): Promise<Alert | undefined> {
  const targets = event.tags.filter(([name]) => name === 'p').map(([, value]) => value);

  if (event.kind === DM_KIND.legacy) {
    if (!targets.includes(state.me) || event.pubkey === state.me) return undefined;
    if (state.blocked?.includes(event.pubkey)) return undefined;
    if (nowSeconds() - event.created_at > MAX_AGE_SECONDS) return undefined;
    if (state.muted.includes(event.pubkey) || !state.known.includes(event.pubkey)) return undefined;
    if (!state.secret) return genericAlert(state);
    const text = state.previews
      ? messagePreview({ kind: DM_KIND.legacy, pubkey: event.pubkey, ...decodeBasicEmoji(await nip04.decrypt(state.secret, event.pubkey, event.content), event.tags) })
      : say(state.language, 'New message');
    if (!text) return undefined;
    return {
      tag: event.pubkey,
      title: nameOf(state, event.pubkey),
      line: text,
      hushed: state.alerts?.[event.pubkey]?.tone === 'none',
      url: conversationRoute(event.pubkey),
      icon: pictureOf(state, event.pubkey),
      at: event.created_at,
    };
  }

  if (event.kind !== 1059 || isExpired(event, nowSeconds())) return undefined;

  const epoch = targets.find((target) => state.groups[target]);
  if (epoch) {
    const group = state.groups[epoch];
    if (!group.secret) {
      const own = state.alerts?.[group.groupId];
      return state.muted.includes(group.groupId) || own?.mentions ? undefined : { ...genericAlert(state), hushed: own?.tone === 'none' };
    }
    const rumor = await unwrapGiftWrap(new NSecSigner(fromHex(group.secret)), event);
    if (!rumor.tags.some(([name, value]) => name === 'p' && value === group.groupId)) return undefined;
    if (group.retiredAt !== undefined && rumor.created_at > group.retiredAt + 60) return undefined;
    const mutedAt = state.groupMuted[group.groupId]?.[rumor.pubkey];
    if (mutedAt !== undefined && rumor.created_at >= mutedAt) return undefined;
    const channel = state.groupChannels?.[group.groupId];
    if (channel && channelHides(channel, rumor.pubkey, rumor.kind, rumor.created_at)) return undefined;
    return rumorAlert(rumor, group.groupId, state, true);
  }

  if (!targets.includes(state.me)) return undefined;
  // Extension and remote-signer logins keep the key away from this device's storage.
  if (!state.secret) {
    const ring = state.callKeys && openRing(event, state.me, state.callKeys);
    if (!ring) return genericAlert(state);
    if (nowSeconds() - event.created_at >= ROOM_RING_SECONDS || event.created_at > nowSeconds() + 60) return undefined;
    const { peer, note } = ring;
    return callNews(peer, note.callId, note.phase === 'offer' ? { video: note.video } : { ended: note.phase === 'end' && note.from === peer }, event.created_at, state, event, note.group);
  }

  const rumor = await unwrapGiftWrap(new NSecSigner(fromHex(state.secret)), event);
  if (rumor.kind === ROOM_CALL_KIND) return roomCallAlert(rumor, state, event);
  if (rumor.kind === CALL_SIGNAL_KIND) return missedCallAlert(rumor, state);
  const participants = getParticipants(rumor);
  if (!participants.includes(state.me) || participants.length > MAX_GROUP_PARTICIPANTS + 1) return undefined;
  return rumorAlert(rumor, conversationIdFromParticipants(participants, state.me), state, false);
}

async function roomCallAlert(rumor: Rumor, state: PushState, envelope: NostrEvent): Promise<Alert | undefined> {
  const peer = roomCallPeer(rumor, state.me);
  if (!peer || !freshRoomCall(rumor, nowSeconds()) || isExpired(rumor, nowSeconds()) ||
      state.blocked?.includes(peer) || state.groups[peer]) return;
  const event = parseRoomCall(rumor, state.me);
  if (!event) return;
  if (event.kind === 'offer') {
    return event.offer.from === state.me || event.offer.group?.moves ? undefined : callNews(peer, event.offer.callId, { video: !!event.offer.video }, rumor.created_at, state, envelope, event.offer.group?.chat);
  }
  if (['ringing', 'hold', 'resume'].includes(event.signal.type)) return;
  return callNews(peer, event.signal.callId, { ended: event.signal.from !== state.me && event.signal.type === 'hangup' }, rumor.created_at, state, envelope, event.signal.group?.chat);
}

/** What a call's news does to its notification: it rings, or its ringing stops (`ended`: the caller gave up). */
async function callNews(peer: string, callId: string, news: { video: boolean } | { ended: boolean }, at: number, state: PushState, envelope: NostrEvent, group?: string): Promise<Alert | undefined> {
  if (state.blocked?.includes(peer)) return;
  // A group's call rings for its members, unless they muted the group. The app checks that the caller is one too.
  if (group && (state.muted.includes(group) || !Object.values(state.groups).some(({ groupId }) => groupId === group))) return;
  const url = conversationRoute(group ?? peer);
  const title = group ? `${nameOf(state, peer)} · ${state.names[group]?.name || say(state.language, 'Group')}` : nameOf(state, peer);
  if ('video' in news) {
    if (state.muted.includes(peer)) return;
    if (!mayRing(state, peer)) {
      if (group) return;
      await saveCallResult(state.me, callId, { end: 'silenced' });
      return { tag: peer, title: nameOf(state, peer), icon: pictureOf(state, peer), line: say(state.language, 'Silenced unknown caller'),
        url, quietUpdate: true, missedCallId: callId, at };
    }
    return {
      tag: peer, title, icon: pictureOf(state, peer),
      line: say(state.language, news.video ? '📹 Incoming video call' : '📞 Incoming voice call'),
      url: url + '?callWrap=' + envelope.id, encryptedInvite: envelope, at, callId,
      ringUntil: at + ROOM_RING_SECONDS, buzz: true,
    };
  }
  await updateCallWake(state.me, peer, callId, 'close');
  if (news.ended) await saveCallResult(state.me, callId, { end: 'missed' });
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) {
    client.postMessage({ type: 'call-wake', owner: state.me, envelope } satisfies WorkerMessage);
  }
  const ringing = await findRingingNotification(state.me, peer, callId);
  if (!ringing) return;
  ringing.close();
  if (!news.ended) return;
  return { tag: peer, title, line: say(state.language, 'Missed call'), icon: pictureOf(state, peer),
    url, buzz: true, quietUpdate: true, missedCallId: callId, at };
}

/** The caller gave up: turn their "incoming call" notification into "missed call". */
async function missedCallAlert(rumor: Rumor, state: PushState): Promise<Alert | undefined> {
  const signal = parseCallSignal(rumor);
  if (!signal || signal.type !== 'hangup' || signal.from === state.me) return undefined;
  if (state.blocked?.includes(signal.from)) return undefined;
  await updateCallWake(state.me, signal.from, signal.callId, 'close');
  const ringing = await findRingingNotification(state.me, signal.from, signal.callId);
  if (!ringing) return undefined;
  ringing.close();
  return {
    tag: signal.from,
    title: nameOf(state, signal.from),
    line: say(state.language, 'Missed call'),
    url: conversationRoute(signal.from),
    icon: pictureOf(state, signal.from),
    buzz: true,
    quietUpdate: true,
    missedCallId: signal.callId,
    at: rumor.created_at,
  };
}

function genericAlert(state: PushState): Alert {
  return { tag: PLAIN_MESSAGE_TAG, title: say(state.language, 'New message'), url: '/' };
}

/** A locked chat's message says neither who wrote nor what. Its calls ring as usual, and reactions stay quiet. */
function hideLocked(alert: Alert | undefined, state: PushState): Alert | undefined {
  if (!alert || alert.callId || alert.missedCallId || !state.locked?.includes(splitRoom(alert.tag).chat)) return alert;
  return alert.receiptIds ? undefined : { ...genericAlert(state), locked: true, hushed: alert.hushed };
}

function rumorAlert(rumor: Rumor, conversationId: string, state: PushState, buzzGroup: boolean): Alert | undefined {
  if (rumor.pubkey === state.me) return undefined;
  // Blocked people never alert: not in a one-to-one chat, not in a group.
  if (state.blocked?.includes(rumor.pubkey) || state.blocked?.includes(conversationId)) return undefined;
  if (nowSeconds() - rumor.created_at > MAX_AGE_SECONDS) return undefined;
  // Muted chats, and those for mentions only, stay quiet except for messages that @mention the user.
  if ((state.muted.includes(conversationId) || state.alerts?.[conversationId]?.mentions) && !mentionsPubkey(rumor.content, state.me)) return undefined;

  const isRoom = buzzGroup || conversationId.includes(',');
  const known = buzzGroup || state.known.includes(rumor.pubkey) || (conversationId === rumor.pubkey && answersInvite(rumor, state.inviteCode));
  const sender = nameOf(state, rumor.pubkey);
  // Each topic has a notification of its own, which opens it.
  const topics = buzzGroup ? state.groupTopics?.[conversationId] : undefined;
  const topic = topics?.length ? topicFor(rumor, topics) : undefined;
  const tag = topic === undefined ? conversationId : topicRoom(conversationId, topic);
  const topicName = topics?.find(({ id }) => id === topic)?.name;
  const url = conversationRoute(conversationId) + topicSearch(topic ?? GENERAL);
  const icon = pictureOf(state, buzzGroup ? conversationId : rumor.pubkey) ?? pictureOf(state, rumor.pubkey);
  const roomName = buzzGroup
    ? (state.names[conversationId]?.name || say(state.language, 'Group')) + (topicName ? ` · ${topicName}` : '')
    : rumor.tags.find(([name]) => name === 'subject')?.[1]?.trim() || say(state.language, 'Group chat');

  if (isBuzz(rumor)) {
    if (!known && !state.buzzFromStrangers) return undefined;
    // A supporter's effect (bomb, fireworks, hearts, rain) shows its own mark and shout.
    const effect = chatEffect(rumor);
    const bomb = effect?.name === 'bomb';
    // The bomb and the fireworks are drawn pictures in the app: the notification shows the same one, not an emoji.
    const drawn = effect && effectPicture(effect);
    const mark = drawn ? '' : `${effect ? effectMark(effect) : '🐝'} `;
    const shout = effect ? effectShout(effect) : 'BUZZ!!!';
    return {
      tag,
      title: `${mark}${isRoom ? roomName : sender}`,
      line: isRoom ? `${sender}: ${shout}` : shout,
      url,
      icon: drawn ?? icon,
      buzz: true,
      bomb,
      at: rumor.created_at,
    };
  }

  // Message requests stay quiet, like in the app.
  if (!known || isGroupJoin(rumor)) return undefined;

  if (rumor.kind === CALL_OFFER_KIND) {
    const offer = parseCallOffer(rumor);
    if (isRoom || !offer) return undefined;
    const video = isVideoCall(rumor);
    const ringing = nowSeconds() - rumor.created_at <= RING_SECONDS;
    return {
      tag: conversationId,
      title: sender,
      line: say(state.language, ringing ? (video ? '📹 Incoming video call' : '📞 Incoming voice call') : video ? 'Missed video call' : 'Missed voice call'),
      url,
      icon,
      buzz: ringing,
      ...(ringing ? { callId: offer.callId } : { missedCallId: offer.callId }),
      at: rumor.created_at,
    };
  }

  let text: string;
  if (rumor.kind === DM_KIND.chat || rumor.kind === DM_KIND.file) {
    // A game invite says which game it is, in the reader's language.
    const game = state.previews && rumor.kind === DM_KIND.chat && parseGameInvite(rumor.content) ? invitedGame(rumor.content) : undefined;
    const recovery = recoveryNote(rumor);
    text = game ? say(state.language, GAME_INVITES[game])
      : state.previews && isInviteAnswer(rumor) ? say(state.language, INVITE_ANSWER)
      : state.previews && recovery ? say(state.language, RECOVERY_PREVIEW[recovery])
      : state.previews ? readableMentions(messagePreview(rumor), (pubkey) => nameOf(state, pubkey)) : say(state.language, 'New message');
  } else if (rumor.kind === DM_KIND.reaction && !isRoom) {
    const emoji = rumor.content.trim();
    if (emoji === '-') return undefined;
    text = state.previews ? say(state.language, 'Reacted {emoji}', { emoji: !emoji || emoji === '+' ? '👍' : [...emoji].slice(0, 8).join('') }) : say(state.language, 'New reaction');
  } else {
    return undefined;
  }
  if (!text) return undefined;

  return {
    tag,
    title: isRoom ? roomName : sender,
    line: isRoom ? `${sender}: ${text}` : text,
    hushed: isSilentMessage(rumor) || state.alerts?.[conversationId]?.tone === 'none',
    ...(rumor.kind === DM_KIND.reaction && { receiptIds: [dmReactionReadId(state.me, rumor.id)] }),
    url,
    icon,
    at: rumor.created_at,
  };
}

/* ------------------------------- notifications ------------------------------ */

async function showAlert(alert: Alert, ref: MessageAlertRef): Promise<void> {
  const shown = gate();
  try {
    await presentAlert(alert, ref, shown);
  } finally {
    shown.open(false);
  }
}

interface Gate {
  /** Resolves once the notification is on screen (true when it was counted on the badge) or was skipped. */
  opened: Promise<boolean>;
  open(counted: boolean): void;
}

function gate(): Gate {
  let open!: (counted: boolean) => void;
  const opened = new Promise<boolean>((resolve) => { open = resolve; });
  return { opened, open };
}

function displayedMessages(data: NotificationData | undefined): MessageLine[] {
  if (!data?.lines?.length || data.callId || data.receiptIds) return [];
  if (data.messageRefs) return completeMessageRefs(data).map((ref, index) => ({ ...ref, line: data.lines[index] }));
  if (!data.at || !Number.isSafeInteger(data.at) || data.at < 0 || !data.envelope || !HEX64.test(data.envelope)) return [];
  return [{ at: data.at, envelope: data.envelope, line: data.lines[data.lines.length - 1] }];
}

/** Undefined suppresses the arrival. Only verified unread lines may be shown again beside it. */
async function unreadMessageHistory(alert: Alert, ref: MessageAlertRef): Promise<MessageLine[] | undefined> {
  const { room, at, owner, envelope } = ref;
  const [existing] = room && at && alert.line && !alert.buzz && !alert.missedCallId
    ? await self.registration.getNotifications({ tag: alert.tag }) : [];
  const prior = existing?.data as NotificationData | undefined;
  const previous = prior?.owner === owner ? displayedMessages(prior).slice(-4) : [];
  if (!room || !at || !previous.length) {
    return await suppressReadNotification(self.registration, ref) ? undefined : [];
  }

  const session = await storedReadSession(owner);
  let read = false;
  let unread: MessageLine[] = [];
  if (session && session.expires > Date.now()) {
    try {
      const key = roomReference(session, room);
      const result = await syncReadMarks(session, [[key, 0]], [], { check: envelope, checks: previous.map(m => m.envelope) });
      const covered = (time: number, id: string) => covers(result.marks[key], result.ties[key], time, id);
      read = result.read || covered(at, envelope);
      if (Array.isArray(result.seen)) {
        const seen = new Set(result.seen);
        unread = previous.filter(m => !seen.has(m.envelope) && !covered(m.at, m.envelope));
      }
    } catch { /* Deliver the new message without repeating unverified older text. */ }
  }
  // A local acknowledgment can commit while the account check is in flight.
  const ledgers = await Promise.all([
    exactReads(owner).catch(() => []),
    exactReads(owner, undefined, 'messages').catch(() => []),
  ]);
  const local = new Set(ledgers.flat().map(row => row.id));
  if (read || local.has(envelope)) {
    await closeExactNotifications(self.registration, owner, new Set([envelope])).catch(() => undefined);
    return;
  }
  return unread.filter(m => !local.has(m.envelope));
}

async function presentAlert(alert: Alert, ref: MessageAlertRef, shown: Gate): Promise<void> {
  // Stack the latest lines of a chat into one notification, like native messengers.
  // A reaction has its own tag so reading it cannot dismiss other chat lines.
  const call = alert.callId ?? alert.missedCallId;
  const tag = call ? `call:${ref.owner}:${alert.tag}:${call}`
    : alert.receiptIds ? `reaction:${ref.owner}:${ref.envelope}` : alert.tag;
  const checkRead = !alert.callId && !alert.quietUpdate;
  const loadingPictures = pictures(alert.icon, alert.callId ? CALL_PICTURE_MS : PICTURE_MS);
  let previous: MessageLine[] = [];
  if (checkRead && alert.receiptIds && await readWithinBudget(ref, shown.opened)) return;
  if (checkRead && !alert.receiptIds) {
    // Another device can read the DM while its picture loads. Closing an alert later
    // cannot undo its sound, so finish the bounded account check before showing it.
    await loadingPictures;
    const unread = await unreadMessageHistory(alert, ref);
    if (!unread) return;
    previous = unread;
  }
  const latest = await pushGet('state');
  if (!latest?.enabled || latest.me !== ref.owner) return;
  if (checkRead && ref.at && ref.room) {
    // A topic is also read when the whole group is.
    const rooms = [...new Set([ref.room, splitRoom(ref.room).chat])];
    const isRead = (at: number, envelope: string) => rooms.some(room => covers(latest.read?.[room] ?? 0, latest.readIds?.[room], at, envelope));
    if (isRead(ref.at, ref.envelope)) return;
    previous = previous.filter(m => !isRead(m.at, m.envelope));
  }
  // The same account can switch to an external signer while a push is being decrypted.
  if (!latest.secret && !latest.callKeys && (alert.callId || alert.quietUpdate)) {
    return showAlert({ ...genericAlert(latest), sound: latest.sound }, { owner: ref.owner, envelope: ref.envelope });
  }
  if (alert.ringUntil && alert.callId && (nowSeconds() >= alert.ringUntil || latest.blocked?.includes(alert.tag) ||
      latest.muted.includes(alert.tag) || !mayRing(latest, alert.tag) ||
      !await updateCallWake(ref.owner, alert.tag, alert.callId, 'notify'))) return;
  const lines = alert.line ? [...previous.map(m => m.line), alert.line.slice(0, 240)] : [];
  const messageRefs = checkRead && ref.room && ref.at && alert.line
    ? [...previous.map(({ at, envelope }) => ({ at, envelope })), { at: ref.at, envelope: ref.envelope }] : [];
  // The plain notification counts the messages it stands for while it stays on screen.
  let count: number | undefined;
  if (alert.tag === PLAIN_MESSAGE_TAG) {
    const [shown] = await self.registration.getNotifications({ tag: PLAIN_MESSAGE_TAG });
    const prior = shown?.data as NotificationData | undefined;
    const before = prior?.owner !== ref.owner ? 0
      : typeof prior.count === 'number' && Number.isSafeInteger(prior.count) && prior.count > 0 ? prior.count : 1;
    count = Math.min(999, before + 1);
  }
  const title = count && count > 1 ? say(latest.language, '{count} new messages', { count: String(count) }) : alert.title;

  const options: RichNotificationOptions = {
    ...(lines.length > 0 && { body: lines.join('\n') }),
    ...await loadingPictures,
    tag,
    renotify: !alert.quietUpdate,
    silent: alert.quietUpdate || !alert.sound,
    requireInteraction: !!alert.callId,
    ...(alert.callId ? { actions: callActions(latest.language, !!alert.encryptedInvite && !!alert.ringUntil) } : !call && !alert.quietUpdate && ref.room && ref.at ? { actions: messageActions(latest.language) } : {}),
    timestamp: (alert.at ?? nowSeconds()) * 1000,
    data: { url: alert.url, lines, callId: alert.callId, ...(call && { callPeer: alert.tag }),
      roomCall: !!alert.ringUntil, owner: ref.owner, at: ref.at, envelope: ref.envelope,
      ...(ref.room && { messageRefs }),
      ...(count && { count }),
      ...(alert.receiptIds && { receiptIds: exactIds(ref) }),
      ...(alert.ringUntil && alert.encryptedInvite && { encryptedInvite: alert.encryptedInvite }) } satisfies NotificationData,
    ...(alert.buzz && alert.sound && !alert.quietUpdate ? { vibrate: alert.callId ? CALL_VIBRATION : alert.bomb ? BOMB_VIBRATION : BUZZ_VIBRATION } : {}),
  };
  const ringingNotification = async () => {
    const shown = await self.registration.getNotifications({ tag });
    return shown.find(item => {
      const data = item.data as NotificationData | undefined;
      return data?.owner === ref.owner && data.callId === alert.callId;
    });
  };
  const present = async () => {
    await self.registration.showNotification(title, options);
    if (checkRead && await suppressReadNotification(self.registration, ref, true)) return false;
    // A sibling can answer during either initial presentation or a repeat.
    if (alert.ringUntil && alert.callId && !await updateCallWake(ref.owner, alert.tag, alert.callId, 'check')) {
      (await ringingNotification())?.close();
      return false;
    }
    return true;
  };
  if (!await present()) return;

  if (alert.quietUpdate) return;
  const badge = ((await pushGet('badge')) ?? 0) + 1;
  await pushSet('badge', badge);
  await setBadge(badge);
  shown.open(true);

  if (!alert.callId) return;
  const deadline = (alert.ringUntil ?? (alert.at ?? 0) + RING_SECONDS) * 1000;
  for (let i = 0; i <= RING_REPEATS; i++) {
    // The last timer retires a still-visible incoming call notification even if the caller went offline.
    const final = i === RING_REPEATS;
    if (final && !alert.ringUntil) return;
    const remaining = deadline - Date.now();
    await new Promise(resolve => setTimeout(resolve, final ? remaining : Math.min(RING_REPEAT_MS, remaining)));
    const waiting = await ringingNotification();
    if (!waiting) return;
    const state = await pushGet('state');
    if (!state?.enabled || state.me !== ref.owner || (!state.secret && !state.callKeys) || state.muted.includes(alert.tag) || state.blocked?.includes(alert.tag)) {
      waiting.close();
      return;
    }
    if (alert.ringUntil && !await updateCallWake(ref.owner, alert.tag, alert.callId, 'check')) {
      (await ringingNotification())?.close();
      return;
    }
    if (Date.now() >= deadline) {
      if (alert.ringUntil) await saveCallResult(ref.owner, alert.callId, { end: 'missed' });
      if (alert.ringUntil) await showAlert({ ...alert, missedCallId: alert.callId, callId: undefined, ringUntil: undefined,
        url: alert.url.split('?')[0], line: say(state.language, 'Missed call'), quietUpdate: true }, ref);
      return;
    }
    // The caller's picture may have arrived since the first ring.
    options.icon = readyNotificationIcon(alert.icon) ?? options.icon;
    if (!await present()) return;
  }
}

/**
 * Was this already read, here or on another device? The local answer is immediate. The
 * server's answer is used when it comes within the budget; when it comes later and says
 * "read", the notification that was shown in the meantime is taken down again.
 */
async function readWithinBudget(ref: MessageAlertRef, shown: Promise<boolean>): Promise<boolean> {
  let late = false;
  const check = suppressReadNotification(self.registration, ref).then(async (read) => {
    if (!read || !late) return read;
    // The answer can land just before the notification does: wait for it, then take it down.
    const counted = await shown;
    await closeExactNotifications(self.registration, ref.owner, new Set(exactIds(ref))).catch(() => undefined);
    if (counted) {
      const badge = Math.max(0, ((await pushGet('badge')) ?? 0) - 1);
      await pushSet('badge', badge);
      await setBadge(badge);
    }
    return read;
  });
  const read = await Promise.race([check, new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), READ_CHECK_MS))]);
  if (read !== undefined) return read;
  late = true;
  later(check);
  return false;
}

async function setBadge(count: number): Promise<void> {
  try {
    const nav = self.navigator as WorkerNavigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (count > 0) await nav.setAppBadge?.(count);
    else await nav.clearAppBadge?.();
  } catch {
    // Badges are optional.
  }
}

/** Bind the user's button press to precisely the signed room offer on this banner. */
async function matchesCallOffer(invite: NostrEvent, data: NotificationData, peer: string, state: PushState): Promise<boolean> {
  const { me: owner, secret } = state;
  if (invite.kind !== 1059 || !invite.tags.some(([name, value]) => name === 'p' && value === owner)) return false;
  if (!secret) {
    const ring = state.callKeys && openRing(invite, owner, state.callKeys);
    return ring?.peer === peer && ring.note.phase === 'offer' && ring.note.callId === data.callId && invite.created_at === data.at
      && nowSeconds() - invite.created_at < ROOM_RING_SECONDS;
  }
  try {
    const rumor = await unwrapGiftWrap(new NSecSigner(fromHex(secret)), invite);
    if (isExpired(rumor, nowSeconds()) || !freshRoomCall(rumor, nowSeconds()) || rumor.created_at !== data.at) return false;
    const call = parseRoomCall(rumor, owner);
    return call?.kind === 'offer' && call.offer.from === peer && call.offer.callId === data.callId;
  } catch { return false; }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data as NotificationData | undefined;
  if (event.action === 'dismiss') {
    if (data?.roomCall && data.owner && data.callId) event.waitUntil(updateCallWake(data.owner, notificationPeer(data, event.notification), data.callId, 'close'));
    return;
  }
  if (event.action === 'mark-read') {
    event.waitUntil(markRead(data, event.notification.tag).catch(() => undefined));
    return;
  }
  const url = safeNotificationPath(data?.url) ?? '/';
  if (event.action === 'reply') {
    const text = (event as NotificationEvent & { reply?: string | null }).reply?.trim();
    // No text field on this system: the tap opens the chat, as a tap on the notification does.
    if (text && data?.owner) {
      event.waitUntil(sendReply(data, event.notification.tag, text, url).catch(() => undefined));
      return;
    }
  }
  event.waitUntil(
    (async () => {
      const invite = data?.roomCall && data.encryptedInvite;
      const fresh = invite && data.owner && invite.id === data.envelope && !isExpired(invite, nowSeconds()) && verifyEvent(invite);
      const decline = event.action === 'decline-call';
      const action = decline ? 'decline' : event.action === 'accept-call' ? 'answer' : undefined;
      const deadline = ((data?.at ?? 0) + (data?.roomCall ? ROOM_RING_SECONDS : RING_SECONDS)) * 1000;
      const state = action ? await pushGet('state') : undefined;
      const peer = notificationPeer(data, event.notification);
      const decision = action && state?.enabled && (state.secret || state.callKeys) && data?.owner === state.me && data.callId && deadline > Date.now() &&
        mayRing(state, peer) && !state.muted.includes(peer) && !state.blocked?.includes(peer) &&
        (data.roomCall ? fresh && await matchesCallOffer(invite, data, peer, state) : !decline) &&
        await updateCallWake(state.me, peer, data.callId, action, deadline);
      if (decline && !decision) return;
      if (fresh) await pushSet('tappedCall', invite);
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const client = windows.find((item) => item.focused) ?? windows.find((item) => item.visibilityState === 'visible') ?? windows[0];
      if (client) {
        const ready = fresh && await passCallToWindow(client, data.owner!, invite);
        if (decision && data?.owner && data.callId && ready) {
          client.postMessage({ type: decline ? 'call-decline' : 'call-answer', owner: data.owner, callId: data.callId } satisfies WorkerMessage);
          // A running app can send an encrypted decline without coming to the front.
          if (decline) return;
        }
        if (fresh && !ready) {
          const navigated = await client.navigate(url);
          if (navigated) { await navigated.focus(); return; }
        }
        client.postMessage({ type: 'navigate', url } satisfies WorkerMessage);
        await client.focus().catch(() => undefined);
        if (decision && !decline && !ready && data?.owner && data.callId) {
          client.postMessage({ type: 'call-answer', owner: data.owner, callId: data.callId } satisfies WorkerMessage);
        }
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

/**
 * A reply typed into a notification. The worker has no way to sign and send a message (the
 * key may live in an extension or on another device), so it leaves the text for the app: an
 * open window sends it at once, without coming to the front. With no window, the app is
 * opened on that chat and sends it as it starts.
 */
async function sendReply(data: NotificationData, room: string, text: string, url: string): Promise<void> {
  if (!data.owner) return;
  await pushSet('pendingReplies', withReply(await pushGet('pendingReplies'), { owner: data.owner, room, text, at: nowSeconds() }));
  // Answering a message means it was read.
  await markRead(data, room).catch(() => undefined);
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (windows.length === 0) {
    await self.clients.openWindow(url);
    return;
  }
  for (const client of windows) client.postMessage({ type: 'reply-waiting' } satisfies WorkerMessage);
}

/** Mark the displayed envelopes and advance the room cursor with its exact boundary. */
async function markRead(data: NotificationData | undefined, room: string): Promise<void> {
  const owner = data?.owner;
  const messages = displayedMessages(data);
  if (!owner || !HEX64.test(owner) || !messages.length || (await pushGet('state'))?.me !== owner) return;
  const ids = [...new Set(messages.map(message => message.envelope))];
  // A late envelope can be older than the lines already on screen.
  const at = Math.min(nowSeconds(), Math.max(...messages.map(message => message.at)));
  const boundary = messages.filter(message => message.at === at).map(message => message.envelope);
  // If storage is full, the live session can still acknowledge this action.
  await queueMessageReads(owner, ids).catch(() => undefined);

  const badge = await markNotificationRead(owner, room, at, boundary, messages);
  if (badge === undefined) return;
  await setBadge(badge);
  const session = await storedReadSession(owner);
  if ((await pushGet('state'))?.me !== owner) return;
  if (session && session.expires > Date.now()) {
    try {
      const latestRetry = Date.now() + EXACT_READ_TTL;
      const result = await syncReadMarks(session, [[roomReference(session, room), at, boundary]], ids);
      if (result?.marks && typeof result.read === 'boolean') {
        await exactReads(owner, rows => rows.map(row => row.pending && row.retryUntil <= latestRetry && ids.includes(row.id)
          ? { ...row, pending: false } : row), 'messages');
        return;
      }
    } catch { /* The exact acknowledgments are queued for another attempt. */ }
  }
  if ('sync' in self.registration) {
    const sync = self.registration.sync as { register(tag: string): Promise<void> };
    await sync.register(EXACT_READ_SYNC + owner);
  }
}

/** The browser replaced our push subscription: register the new one with the server. */
self.addEventListener('pushsubscriptionchange', (event) => {
  (event as ExtendableEvent).waitUntil(
    (async () => {
      const registration = await pushGet('registration');
      if (!registration) return;
      const state = await pushGet('state');
      if (!state?.enabled || state.me !== registration.body.owner) return;
      const subscription = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(registration.vapidKey),
      });
      const current = await pushGet('registration');
      const latest = await pushGet('state');
      if (!latest?.enabled || !current || current.body.owner !== latest.me || current.body.owner !== registration.body.owner
        || current.server !== registration.server || current.vapidKey !== registration.vapidKey) return;
      const { zapIssuers, zapRelays, socialRelays, ...body } = current.body;
      const social = socialRelays?.filter(url => latest.socialRelays?.includes(url));
      const trusted = zapIssuers?.filter(key => latest.zapIssuers?.includes(key));
      await fetch(`${registration.server}/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, ...(social?.length && { socialRelays: social }), ...(trusted?.length && zapRelays?.length ? { zapIssuers: trusted, zapRelays } : {}),
          subscription: subscription.toJSON() }),
      });
    })().catch((error: unknown) => console.debug('Could not renew push subscription', error)),
  );
});
