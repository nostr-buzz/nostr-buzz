/**
 * Page-side notification plumbing: the service worker, the Web Push subscription,
 * the push server registration, local notifications and the app icon badge.
 */
import { EFFECT_PICTURES } from '../dm/conversation';
import { covers } from '../dm/readCursor';
import { language } from '../i18n';
import { sanitizeUrl } from '../sanitize';
import { type PushLanguage, say } from './words';
import { alreadyRead, exactIds, flushVisibleMessageReads, type MessageAlertRef, queueMessageReads, type ReadSession, roomReference, storedReadSession, suppressReadNotification, syncReadMarks } from './dmReads';
import { askNativePush, hasNativePush, listenToAndroidNotices, NATIVE_EVENT, nativePermission, type NativeNews, readNativePush } from './native';
import { cacheConfirmedReactionReads, getReactionReadIds, subscribeReactionReads } from './reactionReads';
import { base64UrlToBytes, closeExactNotifications, completeMessageRefs, exactReads, EXACT_READ_SYNC, followNotificationIds, isReceiptId, type PendingReply, type PushRegistration, pushGet, pushSet, type PushState, safeNotificationPath, splitReplies, type WorkerMessage } from './store';

/** The project's own push server, used unless a build overrides it. */
const DEFAULT_PUSH_SERVER = 'https://push.nostr.buzz';

/**
 * Base URL of the push server. `VITE_PUSH_SERVER_URL` overrides the default at build time;
 * set it to "off" to build without closed-app push.
 */
export const PUSH_SERVER = ((value: string) => (value === 'off' ? '' : value.replace(/\/+$/, '')))(
  (import.meta.env.VITE_PUSH_SERVER_URL || DEFAULT_PUSH_SERVER).trim(),
);

/** Window event (detail = path) fired when a notification asks the app to open a chat. */
export const PUSH_NAVIGATE_EVENT = 'nostr-buzz:navigate';
/** A focused page may claim and present this receipt after checking its active account and settings. */
export const PUSH_ZAP_EVENT = 'nostr-buzz:zap';
/** Window event (detail = reminder id) fired when the worker showed a reminder. */
export const REMINDER_SHOWN_EVENT = 'nostr-buzz:reminder-shown';

const TOKEN_KEY = 'nostr-buzz:push-token';
const SYNCED_KEY = 'nostr-buzz:push-synced';
const RESYNC_AFTER_MS = 12 * 60 * 60 * 1000;
const ICON = '/icons/icon-192.png';
const BADGE = '/icons/badge-96.png';

/**
 * - `off`: notifications are turned off (or nobody is logged in)
 * - `local`: shown only while the app is open in the background
 * - `push`: delivered by the push server, even with the app closed
 * - `error`: the push server could not be reached; behaves like `local`
 */
export type PushDelivery = 'off' | 'local' | 'push' | 'blocked' | 'error';

let delivery: PushDelivery = 'off';
const listeners = new Set<() => void>();

function setDelivery(next: PushDelivery) {
  if (next === delivery) return;
  delivery = next;
  for (const listener of listeners) listener();
}

export function subscribeDelivery(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getDelivery = (): PushDelivery => delivery;

/* --------------------------------- platform -------------------------------- */

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && ('Notification' in window || hasNativePush());
}

export function pushSupported(): boolean {
  return hasNativePush() || notificationsSupported() && 'serviceWorker' in navigator && 'PushManager' in window;
}

export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** Installed to the home screen (the only place iOS allows web notifications). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as { standalone?: boolean }).standalone === true ||
    // The iPhone and Android apps (ios/, android/), which are already installed.
    navigator.userAgent.includes('NostrBuzzApp')
  );
}

export function notificationPermission(): NotificationPermission {
  if (hasNativePush()) return nativePermission();
  return notificationsSupported() ? Notification.permission : 'denied';
}

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (hasNativePush()) {
    const { permission } = await askNativePush();
    // Nothing else on the page notices that it was just allowed.
    if (permission === 'granted') void syncPush(latestTarget);
    return permission;
  }
  if (!notificationsSupported()) return 'denied';
  if (Notification.permission !== 'default') return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/* ------------------------------ service worker ------------------------------ */

let registered = false;

/** What the iPhone or Android app passes on: a tapped notification, or a test that reached the phone. */
export function listenToNativeApp(): void {
  if (!hasNativePush()) return;
  listenToAndroidNotices();
  window.addEventListener(NATIVE_EVENT, (event) => {
    const news = (event as CustomEvent<NativeNews | undefined>).detail;
    if (news?.type === 'open') {
      const url = safeNotificationPath(news.path);
      if (url) window.dispatchEvent(new CustomEvent(PUSH_NAVIGATE_EVENT, { detail: url }));
    } else if (news?.type === 'test' && news.id) {
      void pushSet('callTestShown', { id: news.id, at: Date.now() }).then(() => window.dispatchEvent(new CustomEvent(PUSH_TEST_ARRIVED_EVENT)));
    }
  });
}

/** Register the service worker once and listen for "open this chat" requests from it. */
export function registerServiceWorker(): void {
  if (registered || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  registered = true;
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent<WorkerMessage | undefined>) => {
    const data = event.data;
    if (data?.type === 'navigate') {
      const url = safeNotificationPath(data.url);
      if (url) window.dispatchEvent(new CustomEvent(PUSH_NAVIGATE_EVENT, { detail: url }));
    } else if (data?.type === 'test-arrived' && data.call) {
      window.dispatchEvent(new CustomEvent(PUSH_TEST_ARRIVED_EVENT));
    } else if (data?.type === 'reply-waiting') {
      window.dispatchEvent(new CustomEvent(PUSH_REPLY_EVENT));
    } else if (data?.type === 'zap') {
      window.dispatchEvent(new CustomEvent(PUSH_ZAP_EVENT, { detail: { owner: data.owner, receipt: data.receipt } }));
    } else if (data?.type === 'reminder-shown') {
      window.dispatchEvent(new CustomEvent(REMINDER_SHOWN_EVENT, { detail: data.id }));
    }
  });
  // A new worker took this page over (an update): it did not see the page load either.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    navigator.serviceWorker.controller?.postMessage({ type: 'save-app' });
  });
  const register = () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(
      // This page loaded before the worker could save it: ask it to, so the app opens offline.
      () => navigator.serviceWorker.ready.then((registration) => registration.active?.postMessage({ type: 'save-app' })),
      (error: unknown) => {
        console.debug('Service worker registration failed', error);
      },
    );
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

async function getRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 8000)),
    ]);
  } catch {
    return undefined;
  }
}

/* -------------------------------- push server ------------------------------- */

function getToken(): string {
  try {
    const stored = localStorage.getItem(TOKEN_KEY);
    if (stored && /^[0-9a-f]{64}$/.test(stored)) return stored;
  } catch {
    // Storage blocked: use a token for this session only.
  }
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // See above.
  }
  return token;
}

async function api<T>(path: string, body?: unknown, timeout = 10_000): Promise<T> {
  const response = await fetch(`${PUSH_SERVER}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error(`Push server answered ${response.status}`);
  return (await response.json()) as T;
}

let vapidKey: string | undefined;
let verifiedFingerprint: string | undefined;

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const bytes = new Uint8Array(a);
  return bytes.length === b.length && bytes.every((value, index) => value === b[index]);
}

export interface PushTarget {
  /** The user's "Notifications" setting. */
  enabled: boolean;
  /** Deliver through the push server (off = only while the app is open). */
  push: boolean;
  owner: string;
  /** Pubkeys to hear about: the user plus their group keys. */
  watch: string[];
  relays: string[];
  legacy: boolean;
  zapIssuers?: string[];
  zapRelays?: string[];
  socialRelays?: string[];
  calls?: string;
}

let queue: Promise<void> = Promise.resolve();
let latestTarget: PushTarget | undefined;

/** Bring the push subscription in line with the account. Calls run one after another. */
export function syncPush(target: PushTarget | undefined): Promise<void> {
  latestTarget = target;
  queue = queue
    .then(() => applyPush(target))
    .catch((error: unknown) => {
      console.debug('Push sync failed', error);
      if (!target?.enabled || notificationPermission() !== 'granted') setDelivery('off');
      else setDelivery(error instanceof DOMException && error.name === 'NotAllowedError' ? 'blocked' : 'error');
    });
  return queue;
}

async function applyPush(target: PushTarget | undefined): Promise<void> {
  const native = hasNativePush() ? await readNativePush() : undefined;
  if (!target?.enabled || notificationPermission() !== 'granted') {
    await removePush();
    setDelivery('off');
    return;
  }
  if (!target.push) {
    await removePush();
    setDelivery('local');
    return;
  }
  if (!PUSH_SERVER || !pushSupported()) {
    setDelivery('local');
    return;
  }
  if (native) {
    if (!native.endpoint) setDelivery('error');
    else await register(target, { endpoint: native.endpoint });
    return;
  }
  const registration = await getRegistration();
  if (!registration) {
    setDelivery('error');
    return;
  }

  vapidKey ??= (await api<{ key: string }>('/vapid')).key;
  const keyBytes = base64UrlToBytes(vapidKey);
  let subscription = await registration.pushManager.getSubscription();
  const exposedKey = subscription?.options?.applicationServerKey;
  const priorKey = subscription && !exposedKey ? (await pushGet('registration'))?.vapidKey : undefined;
  const keyChanged = exposedKey ? !sameKey(exposedKey, keyBytes) : priorKey && priorKey !== vapidKey;
  if (subscription && keyChanged) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes });
  await register(target, subscription.toJSON(), vapidKey);
}

/** Tell the push server about this device. `vapid` only for Web Push, whose worker can register again by itself. */
async function register(target: PushTarget, subscription: PushSubscriptionJSON, vapid?: string): Promise<void> {
  const body: PushRegistration['body'] = {
    token: getToken(),
    owner: target.owner,
    watch: [...new Set(target.watch)].sort(),
    relays: [...new Set(target.relays)].sort(),
    legacy: target.legacy,
    ...(target.socialRelays?.length && { socialRelays: [...new Set(target.socialRelays)].sort() }),
    ...(target.zapIssuers?.length && target.zapRelays?.length ? {
      zapIssuers: [...new Set(target.zapIssuers)].sort(),
      zapRelays: [...new Set(target.zapRelays)].sort(),
    } : {}),
    ...(target.calls && { calls: target.calls }),
  };
  const fingerprint = JSON.stringify([PUSH_SERVER, subscription.endpoint, body]);
  if (verifiedFingerprint !== fingerprint || !recentlySynced(fingerprint)) {
    await api('/subscribe', { ...body, subscription });
    rememberSynced(fingerprint);
    if (vapid) await pushSet('registration', { server: PUSH_SERVER, vapidKey: vapid, body });
    verifiedFingerprint = fingerprint;
  }
  setDelivery('push');
}

function recentlySynced(fingerprint: string): boolean {
  try {
    const stored = JSON.parse(localStorage.getItem(SYNCED_KEY) ?? 'null') as { fingerprint?: string; at?: number } | null;
    return stored?.fingerprint === fingerprint && Date.now() - (stored.at ?? 0) < RESYNC_AFTER_MS;
  } catch {
    return false;
  }
}

function rememberSynced(fingerprint: string | undefined) {
  try {
    if (fingerprint) localStorage.setItem(SYNCED_KEY, JSON.stringify({ fingerprint, at: Date.now() }));
    else localStorage.removeItem(SYNCED_KEY);
  } catch {
    // Only an optimization.
  }
}

async function removePush(): Promise<void> {
  verifiedFingerprint = undefined;
  let wasRegistered: boolean;
  try {
    wasRegistered = localStorage.getItem(SYNCED_KEY) !== null;
  } catch {
    wasRegistered = false;
  }
  rememberSynced(undefined);
  await pushSet('registration', undefined);
  if (PUSH_SERVER && wasRegistered) {
    await api('/unsubscribe', { token: getToken() }).catch(() => undefined);
  }
  if (!pushSupported() || hasNativePush()) return;
  const registration = await navigator.serviceWorker.getRegistration('/').catch(() => undefined);
  const subscription = await registration?.pushManager.getSubscription().catch(() => null);
  await subscription?.unsubscribe().catch(() => false);
}

/**
 * Ask the push server to wake this device at `at` (ms) for a reminder. Only the id and the
 * time leave the device. False when closed-app push is off here or the server said no.
 */
export async function remindRemotely(id: string, at: number): Promise<boolean> {
  if (delivery !== 'push' || !PUSH_SERVER) return false;
  return api('/remind', { token: getToken(), id, at }, 5000).then(() => true, () => false);
}

export async function cancelRemoteReminder(id: string): Promise<void> {
  if (!PUSH_SERVER) return;
  await api('/remind', { token: getToken(), id, cancel: true }, 5000).catch(() => undefined);
}

/** Show a reminder as a system notification from the page (its time came while the app was open). */
export async function showReminderNotification(reminder: { id: string; title: string; body: string; url: string }): Promise<boolean> {
  if (notificationPermission() !== 'granted' || hasNativePush()) return false;
  const options = { body: reminder.body, tag: `reminder:${reminder.id}`, icon: ICON, badge: BADGE,
    data: { url: safeNotificationPath(reminder.url) ?? '/', lines: [] } };
  try {
    const registration = await getRegistration();
    if (registration) await registration.showNotification(reminder.title, options);
    else new Notification(reminder.title, options).onclick = () => {
      window.focus();
      window.dispatchEvent(new CustomEvent(PUSH_NAVIGATE_EVENT, { detail: options.data.url }));
    };
    return true;
  } catch {
    return false;
  }
}

/**
 * Tell the push server about gift wraps this device is about to publish for its own
 * account, so the user's devices are not alerted about their own messages.
 * Resolves quickly even when the server is slow: sending never waits on it for long.
 */
export async function ignoreOwnWraps(ids: string[]): Promise<void> {
  if (delivery !== 'push' || ids.length === 0) return;
  await api('/ignore', { token: getToken(), ids }, 1500).catch(() => undefined);
}

/** Acknowledge recent envelopes already handled by this foreground device during the server's delivery grace period. */
export function acknowledgeForegroundMessage(owner: string, id: string, createdAt: number): void {
  if (delivery !== 'push' || document.visibilityState !== 'visible' || !document.hasFocus() ||
      Math.abs(Date.now() / 1000 - createdAt) > 30) return;
  void api('/handled', { token: getToken(), owner, id }, 1500).catch(() => undefined);
}

/** An actual read belongs to the account, including when this browser has push turned off. */
export async function acknowledgeChatRead(
  owner: string, room: string, at: number, boundary: string[], ids: string[], ready?: ReadSession,
): Promise<void> {
  if (!PUSH_SERVER || !ids.length) return;
  const session = ready?.owner === owner && ready.server === PUSH_SERVER && ready.expires > Date.now() ? ready : undefined;
  const newest = ids.slice(-128);
  // Start the authenticated request in the read handler itself. An IndexedDB round trip
  // before fetch is enough for a closing tab to lose the opportunity to use keepalive.
  let sent: Promise<boolean> | undefined;
  if (session && navigator.onLine) {
    const rooms: [string, number, string[]][] = boundary.length <= 128 && boundary.every(isReceiptId)
      ? [[roomReference(session, room), at, boundary]] : [];
    sent = syncReadMarks(session, rooms, newest, { keepalive: true })
      .then(result => Boolean(result.marks && typeof result.read === 'boolean'), () => false);
  }
  const [confirmed] = await Promise.all([sent, queueMessageReads(owner, ids)]);
  if (confirmed) {
    const acknowledged = new Set(newest);
    await exactReads(owner, rows => rows.map(row => row.pending && acknowledged.has(row.id) ? { ...row, pending: false } : row), 'messages');
    if (newest.length === ids.length) return;
  }
  if (!sent || confirmed) {
    const stored = session ?? await storedReadSession(owner);
    if (navigator.onLine && stored?.server === PUSH_SERVER && stored.expires > Date.now() &&
        await flushVisibleMessageReads(stored).then(more => !more, () => false)) return;
  }
  const registration = await navigator.serviceWorker?.getRegistration('/');
  if (registration && 'sync' in registration) {
    const sync = registration.sync as { register(tag: string): Promise<void> };
    await sync.register(EXACT_READ_SYNC + owner);
  }
}

export function fitsInlinePush(event: { id: string; kind: number }): boolean {
  // Match MAX_INLINE_EVENT on the push server: larger notifications carry a relay pointer.
  return new TextEncoder().encode(JSON.stringify({ t: 'e', e: event })).byteLength <= 3400;
}

/** Notify the recipient independently of the sender's notification settings. */
/**
 * `call: 'offer'` tells the server this wrap is a call invitation. It cannot read the wrap,
 * and uses the hint only to attach a plain "Incoming call" for iPhones (declarative push).
 * `reply` is what this caller asks with whether the other phone rings (lib/calls/callReply.ts).
 * `silent`: this message was sent quietly, so its notification makes no sound.
 * Resolves once the server has it, or didn't answer.
 */
export function notifyPush(event: { id: string; kind: number }, relays: string[], { call, reply, silent }: { call?: 'offer'; reply?: string; silent?: boolean } = {}): Promise<void> {
  if (!PUSH_SERVER) return Promise.resolve();
  return fetch(`${PUSH_SERVER}/notify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, relays: relays.slice(0, 4), ...(call && { call, reply }), ...(silent && { silent }) }),
    keepalive: true,
    // A quiet message waits for the answer before it goes to the relays.
    signal: AbortSignal.timeout(silent ? 1500 : 6000),
  }).then(() => undefined, () => undefined);
}

/**
 * Ask the push server not to forward these events to anyone. Used for housekeeping
 * messages (read receipts) that should never show up as a notification.
 */
export async function quietWraps(ids: string[]): Promise<void> {
  if (!PUSH_SERVER || ids.length === 0) return;
  await api('/quiet', { ids }, 1500).catch(() => undefined);
}

/** Fires in open windows when a reply typed into a notification is waiting to be sent. */
export const PUSH_REPLY_EVENT = 'nostr-buzz:reply-waiting';

/**
 * Take this account's replies that were typed into notifications, removing them from the
 * waiting list. A lock keeps two open tabs from both taking (and sending) the same reply.
 */
export async function takePendingReplies(owner: string): Promise<PendingReply[]> {
  const take = async () => {
    const { mine, rest } = splitReplies(await pushGet('pendingReplies'), owner, Math.floor(Date.now() / 1000));
    if (mine.length > 0) await pushSet('pendingReplies', rest.length > 0 ? rest : undefined);
    return mine;
  };
  if (typeof navigator === 'undefined' || !navigator.locks) return take();
  return navigator.locks.request('nostr-buzz-pending-replies', take);
}

/** Fires in open windows when a test notification reaches this device. */
export const PUSH_TEST_ARRIVED_EVENT = 'nostr-buzz:test-arrived';

/**
 * Ring this device the way an incoming call would: the same server path, urgency and
 * retries, and a notification that looks and vibrates like a call. Returns the delay
 * accepted by the server. Older servers deliver immediately.
 */
export async function sendTestCall(id: string): Promise<number> {
  const target = latestTarget;
  if (!target?.enabled || !target.push) throw new Error('Turn on push when the app is closed first.');
  verifiedFingerprint = undefined;
  await syncPush(target);
  if (delivery === 'blocked') throw new Error('Allow notifications for this installed app in your device settings.');
  if (delivery !== 'push' || latestTarget?.owner !== target.owner) throw new Error('This device could not register for push.');
  const reply = await api<{ delaySeconds?: number }>('/test', { token: getToken(), call: true, lockScreen: true, id });
  return reply.delaySeconds ?? 0;
}

export async function sendTestPush(background: boolean): Promise<void> {
  // The phone apps stop the page in the background: there, every notification comes from the server.
  if (background || hasNativePush()) {
    const target = latestTarget;
    if (!target?.enabled || !target.push) throw new Error('Turn on background notifications for this account first.');
    verifiedFingerprint = undefined;
    await syncPush(target);
    if (delivery === 'blocked') throw new Error('Allow notifications for this installed app in your device settings.');
    if (delivery !== 'push' || latestTarget?.owner !== target.owner) throw new Error('This device could not register for background notifications.');
    await api('/test', { token: getToken() });
    return;
  }
  const registration = await getRegistration();
  const words = language() === 'en' ? undefined : language() as PushLanguage;
  const options = { body: say(words, 'You will get messages here while the app is open.'), icon: ICON, tag: 'nostr-buzz-test' };
  if (registration) await registration.showNotification(say(words, 'Notifications work 🐝'), options);
  else new Notification(say(words, 'Notifications work 🐝'), options);
}

/* ------------------------------ local fallbacks ------------------------------ */

/** Mirror what the service worker needs (or forget it on logout). */
export function writePushState(state: PushState | undefined): Promise<void> {
  return pushSet('state', state);
}

/** The app's own pictures, which need no https check. */
const LOCAL_PICTURES = new Set<string>(Object.values(EFFECT_PICTURES));

/**
 * Show a notification from the page. Skipped when the push server delivers them,
 * so the same message never alerts twice.
 */
export async function showLocalNotification(title: string, body: string, tag: string, url: string, silent = false, ref?: MessageAlertRef, picture?: string): Promise<void> {
  if (delivery === 'push' || notificationPermission() !== 'granted' || hasNativePush()) return;
  const path = safeNotificationPath(url) ?? '/';
  const receiptIds = ref?.receiptIds && exactIds(ref);
  const options = { body, tag: receiptIds ? `reaction:${ref!.owner}:${ref!.envelope}` : tag,
    icon: (picture && LOCAL_PICTURES.has(picture) ? picture : sanitizeUrl(picture)) ?? ICON, badge: BADGE, silent, data: { url: path, lines: [body], owner: ref?.owner, at: ref?.at, envelope: ref?.envelope, receiptIds } };
  try {
    // Mobile browsers only allow notifications from a service worker.
    const registration = await getRegistration();
    if (registration) {
      if (ref && await suppressReadNotification(registration, ref)) return;
      await registration.showNotification(title, options);
      if (ref) await suppressReadNotification(registration, ref, true);
      return;
    }
    if (ref && await alreadyRead(ref)) return;
    const notification = new Notification(title, options);
    if (ref) {
      const check = () => {
        if (exactIds(ref).some(id => getReactionReadIds(ref.owner).has(id))) {
          notification.close();
          unsubscribe();
        }
      };
      const unsubscribe = subscribeReactionReads(ref.owner, check);
      notification.addEventListener('close', unsubscribe, { once: true });
      check();
    }
    notification.onclick = () => {
      window.focus();
      window.dispatchEvent(new CustomEvent(PUSH_NAVIGATE_EVENT, { detail: path }));
      notification.close();
    };
  } catch {
    // Notifications are best effort.
  }
}

/** Revisit a bounded rotating slice of visible banners when another device may have read them. */
export async function reconcileReadNotifications(session: ReadSession, offset: number, signal: AbortSignal): Promise<number> {
  const registration = await navigator.serviceWorker?.getRegistration('/');
  if (!registration) return offset;
  const notices = (await registration.getNotifications?.()) ?? [];
  const candidates = notices.filter(n => n.data?.owner === session.owner && !n.data.callId &&
    (Array.isArray(n.data.receiptIds) || n.tag === 'nostr-buzz-message' || completeMessageRefs(n.data).length || followNotificationIds(n, session.owner).length));
  const ids = [...new Set<string>(candidates.flatMap(n => {
    const data = n.data;
    return [...followNotificationIds(n, session.owner), data.envelope, ...completeMessageRefs(data).map(ref => ref.envelope),
      ...(Array.isArray(data.receiptIds) ? data.receiptIds.slice(0, 5) : [])].filter(isReceiptId);
  }))];
  if (!ids.length) return 0;
  const ledgers = await Promise.all([exactReads(session.owner), exactReads(session.owner, undefined, 'messages')]);
  const local = new Set(ledgers.flat().map(row => row.id));
  const seen = new Set(ids.filter(id => local.has(id)));
  await closeExactNotifications(registration, session.owner, seen);
  const batch = Array.from({ length: Math.min(ids.length, 128) }, (_, index) => ids[(offset + index) % ids.length]);
  const checks = batch.filter(id => !seen.has(id));
  if (checks.length) {
    const result = await syncReadMarks(session, [], [], { signal, checks });
    const remote = Array.isArray(result.seen) ? result.seen.filter(id => checks.includes(id)) : [];
    signal.throwIfAborted();
    for (const id of remote) seen.add(id);
    await closeExactNotifications(registration, session.owner, seen);
    const socialIds = new Set(candidates.flatMap(n => [...followNotificationIds(n, session.owner), ...(n.data.receiptIds ?? [])]));
    await cacheConfirmedReactionReads(session.owner, remote.filter(id => socialIds.has(id)));
  }
  return (offset + batch.length) % ids.length;
}

/** Dismiss a chat's notifications once it has been read. */
export async function closeNotifications(tag?: string, until?: number, owner?: string, ids?: string[]): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const notifications = (await registration?.getNotifications?.()) ?? [];
    for (const notification of notifications) {
      const data = notification.data;
      // A whole group takes its topics' notifications along.
      if (tag && notification.tag !== tag && data?.callPeer !== tag && !notification.tag.startsWith(`${tag}/`)) continue;
      if (owner && data?.owner && data.owner !== owner) continue;
      if (until !== undefined) {
        if (data?.callId || !covers(until, ids, data?.at ?? Infinity, data?.envelope)) continue;
        if (data.lines?.length > 1) {
          const refs = completeMessageRefs(data);
          // Legacy groups only have a timestamp for their last arrival.
          if (refs.length ? refs.some(ref => !covers(until, ids, ref.at, ref.envelope)) : data.at >= until) continue;
        }
      }
      notification.close();
    }
  } catch {
    // Not supported everywhere.
  }
}
