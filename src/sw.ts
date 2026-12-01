/// <reference lib="webworker" />
/**
 * nostr.buzz service worker.
 *
 * Receives Web Push messages from the push server (an encrypted gift wrap, or a pointer to
 * one), decrypts them on the device and shows a WhatsApp-style notification. Nothing readable
 * ever leaves the device.
 */
import { type NostrEvent, NSecSigner } from '@nostrify/nostrify';
import { nip04, verifyEvent } from 'nostr-tools';

import {
  conversationIdFromParticipants,
  conversationRoute,
  getParticipants,
  isBuzz,
  MAX_GROUP_PARTICIPANTS,
  messagePreview,
} from '@/lib/dm/conversation';
import { CALL_OFFER_KIND, CALL_SIGNAL_KIND, isVideoCall, parseCallOffer, parseCallSignal, RING_SECONDS } from '@/lib/calls/protocol';
import { unwrapGiftWrap } from '@/lib/dm/nip17';
import { DM_KIND, type Rumor } from '@/lib/dm/types';
import { shortNpub } from '@/lib/format';
import { fromHex, isGroupJoin } from '@/lib/groups/groups';
import { mentionsPubkey, readableMentions } from '@/lib/mentions';
import { covers } from '@/lib/dm/readCursor';
import { alreadyRead, type MessageAlertRef } from '@/lib/push/dmReads';
import { base64UrlToBytes, claimZapAlert, formatZapAlert, pushGet, type PushPayload, pushSet, type PushState, safeNotificationPath, type WorkerMessage } from '@/lib/push/store';
import { normalizeRelayUrl, sanitizeUrl } from '@/lib/sanitize';
import { parseZapNotification } from '@/lib/social/zapNotification';
import { serveMobilePairing, stopPairingSession } from '@/lib/wallet/sparkPairingWorker';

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
const CALL_VIBRATION = [500, 250, 500, 250, 500, 250, 500, 250, 500];
const QUIET_TAG = 'nostr-buzz-quiet';
/** Buttons on an incoming call notification (where the system shows them). */
const CALL_ACTIONS = [
  { action: 'answer', title: 'Answer' },
  { action: 'dismiss', title: 'Dismiss' },
];
/** A call notification alerts again this often, like a phone that keeps ringing. */
const RING_REPEAT_MS = 6000;
const RING_REPEATS = 3;

/** Notification options browsers support but TypeScript's DOM lib doesn't list. */
interface RichNotificationOptions extends NotificationOptions {
  actions?: { action: string; title: string }[];
  renotify?: boolean;
  vibrate?: number[];
  timestamp?: number;
}

interface NotificationData {
  owner?: string;
  at?: number;
  envelope?: string;
  url: string;
  lines: string[];
  /** Set on "incoming call" notifications, so a later hang-up can find them. */
  callId?: string;
}

/** What to show for one push. `undefined` means "nothing". */
interface Alert {
  tag: string;
  title: string;
  line: string;
  url: string;
  icon?: string;
  buzz?: boolean;
  at?: number;
  /** Play the system sound. */
  sound?: boolean;
  /** An incoming call: stays on screen until answered or dismissed. */
  callId?: string;
  /** Replace what is shown without alerting again (a call that was not answered). */
  quietUpdate?: boolean;
}

/**
 * WebKit (Safari, every iOS browser) revokes a push subscription after a few pushes that
 * show nothing. Other browsers allow silent pushes within a budget.
 */
const mustAlwaysShow = /AppleWebKit/.test(self.navigator.userAgent) && !/Chrome|Chromium|Edg\/|Android/.test(self.navigator.userAgent);

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const source = event.source;
  if (!source || !('url' in source) || source.type !== 'window' || new URL(source.url).origin !== self.location.origin) return;
  if (event.data?.type === 'stop-spark-pairing') stopPairingSession(event.data.id);
  if (event.data?.type === 'spark-pairing' && event.ports[0]) {
    const inBackground = async () => {
      const owner = await self.clients.get(source.id);
      return owner?.type === 'window' && (owner as WindowClient).visibilityState === 'hidden';
    };
    event.waitUntil(serveMobilePairing(event.data, event.ports[0], inBackground).catch(() => undefined));
  }
});

// Always ask the network for the app's HTML, so a reload after a deploy gets the new
// version instead of a copy the browser cached a few minutes ago.
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request, { cache: 'no-cache' }).catch(() => fetch(event.request)));
});

self.addEventListener('push', (event) => {
  event.waitUntil(
    onPush(event).catch(async (error: unknown) => {
      console.debug('Push handling failed', error);
      await quiet();
    }),
  );
});

async function onPush(event: PushEvent): Promise<void> {
  let payload: PushPayload | undefined;
  try {
    payload = event.data?.json() as PushPayload | undefined;
  } catch {
    payload = undefined;
  }
  if (!payload || typeof payload !== 'object') return quiet();

  if (payload.t === 't') {
    await self.registration.showNotification('Notifications work 🐝', {
      body: 'You will get messages here, even with the app closed.',
      icon: ICON,
      badge: BADGE,
      tag: 'nostr-buzz-test',
      data: { url: '/settings', lines: [] } satisfies NotificationData,
    });
    return;
  }

  const state = await pushGet('state');
  if (!state?.enabled) return quiet();
  const inline = payload.t === 'e' ? parseEvent(payload.e) : undefined;
  if (inline?.kind === 9735) return deliverZap(inline, state.me);

  // A window the user is looking at already shows the message and plays its sound.
  // A visible tab is not enough: on a desktop it stays "visible" behind other apps.
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const focused = windows.some((client) => client.visibilityState === 'visible' && client.focused);
  if (focused && !(payload.t === 'r' && state.zapIssuers?.length)) return quiet();

  const nostrEvent = inline ?? (payload.t === 'r' ? await fetchEvent(payload.id, payload.r) : undefined);
  if (nostrEvent?.kind === 9735) return deliverZap(nostrEvent, state.me);
  if (focused) return quiet();
  if (!nostrEvent || !verifyEvent(nostrEvent)) return quiet();

  const alert = await buildAlert(nostrEvent, state);
  if (!alert) return quiet();
  const ref: MessageAlertRef = { owner: state.me, envelope: nostrEvent.id, room: alert.at ? alert.tag : undefined, at: alert.at };
  await showAlert({ ...alert, sound: state.sound !== false }, ref);
}

function verifiedZap(receipt: NostrEvent, owner: string, state: PushState | undefined) {
  const now = nowSeconds();
  if (!state?.enabled || state.me !== owner || !state.zapIssuers?.length ||
    !Number.isSafeInteger(receipt.created_at) || receipt.created_at < now - ZAP_MAX_AGE_SECONDS || receipt.created_at > now + 60) return;
  return parseZapNotification(receipt, owner, state.zapIssuers, new Set([...(state.blocked ?? []), owner]));
}

async function deliverZap(receipt: NostrEvent, owner: string): Promise<void> {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // A pointer fetch or a window lookup can outlive a change of account or settings.
  const zap = verifiedZap(receipt, owner, await pushGet('state'));
  if (!zap) return quiet();
  const focused = windows.find(client => client.focused && client.visibilityState === 'visible');
  if (focused) {
    focused.postMessage({ type: 'zap', owner, receipt } satisfies WorkerMessage);
    return quiet();
  }
  if (!await claimZapAlert(owner, zap.paymentHash)) return quiet();
  const latest = await pushGet('state');
  if (!latest || !verifiedZap(receipt, owner, latest)) return quiet();
  const { title, body, url } = formatZapAlert(zap, latest.previews, latest.names?.[zap.actor]?.name);
  await self.registration.showNotification(title, {
    body, icon: ICON, badge: BADGE, silent: latest.sound !== true,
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

/** Events too big for a push payload are fetched from the relay that had them. */
/** Try each relay in turn: some only serve gift wraps after a login. */
async function fetchEvent(id: string, relays: string[]): Promise<NostrEvent | undefined> {
  if (!HEX64.test(id) || !Array.isArray(relays)) return undefined;
  const urls = relays.map((relay) => normalizeRelayUrl(String(relay))).filter((relay): relay is string => !!relay?.startsWith('wss://'));
  for (const url of urls.slice(0, 3)) {
    const event = await fetchEventFrom(url, id);
    if (event) return event;
  }
  return undefined;
}

function fetchEventFrom(url: string, id: string): Promise<NostrEvent | undefined> {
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
    const timer = setTimeout(() => finish(), 5000);
    try {
      socket = new WebSocket(url);
      socket.onopen = () => socket?.send(JSON.stringify(['REQ', 'push', { ids: [id], limit: 1 }]));
      socket.onerror = () => finish();
      socket.onclose = () => finish();
      socket.onmessage = (message) => {
        try {
          const data: unknown = JSON.parse(String(message.data));
          if (!Array.isArray(data)) return;
          if (data[0] === 'EOSE' || data[0] === 'CLOSED') finish();
          if (data[0] !== 'EVENT') return;
          const event = parseEvent(data[2]);
          if (event?.id === id) finish(event);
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
    if (!state.secret) return genericAlert();
    const text = state.previews
      ? messagePreview({ kind: DM_KIND.legacy, tags: event.tags, content: await nip04.decrypt(state.secret, event.pubkey, event.content) })
      : 'New message';
    if (!text) return undefined;
    return {
      tag: event.pubkey,
      title: nameOf(state, event.pubkey),
      line: text,
      url: conversationRoute(event.pubkey),
      icon: pictureOf(state, event.pubkey),
      at: event.created_at,
    };
  }

  if (event.kind !== 1059) return undefined;

  const epoch = targets.find((target) => state.groups[target]);
  if (epoch) {
    const group = state.groups[epoch];
    const rumor = await unwrapGiftWrap(new NSecSigner(fromHex(group.secret)), event);
    if (!rumor.tags.some(([name, value]) => name === 'p' && value === group.groupId)) return undefined;
    if (group.retiredAt !== undefined && rumor.created_at > group.retiredAt + 60) return undefined;
    const mutedAt = state.groupMuted[group.groupId]?.[rumor.pubkey];
    if (mutedAt !== undefined && rumor.created_at >= mutedAt) return undefined;
    return rumorAlert(rumor, group.groupId, state, true);
  }

  if (!targets.includes(state.me)) return undefined;
  // Extension and remote-signer logins keep the key away from this device's storage.
  if (!state.secret) return genericAlert();

  const rumor = await unwrapGiftWrap(new NSecSigner(fromHex(state.secret)), event);
  if (rumor.kind === CALL_SIGNAL_KIND) return missedCallAlert(rumor, state);
  const participants = getParticipants(rumor);
  if (!participants.includes(state.me) || participants.length > MAX_GROUP_PARTICIPANTS + 1) return undefined;
  return rumorAlert(rumor, conversationIdFromParticipants(participants, state.me), state, false);
}

/** The caller gave up: turn their "incoming call" notification into "missed call". */
async function missedCallAlert(rumor: Rumor, state: PushState): Promise<Alert | undefined> {
  const signal = parseCallSignal(rumor);
  if (!signal || signal.type !== 'hangup' || signal.from === state.me) return undefined;
  if (state.blocked?.includes(signal.from)) return undefined;
  const shown = await self.registration.getNotifications({ tag: signal.from });
  const ringing = shown.find((item) => (item.data as NotificationData | undefined)?.callId === signal.callId);
  if (!ringing) return undefined;
  return {
    tag: signal.from,
    title: nameOf(state, signal.from),
    line: 'Missed nostr.buzz call',
    url: conversationRoute(signal.from),
    icon: pictureOf(state, signal.from),
    buzz: true,
    quietUpdate: true,
    at: rumor.created_at,
  };
}

function genericAlert(): Alert {
  return { tag: 'nostr-buzz-message', title: 'nostr.buzz', line: 'New message', url: '/' };
}

function rumorAlert(rumor: Rumor, conversationId: string, state: PushState, buzzGroup: boolean): Alert | undefined {
  if (rumor.pubkey === state.me) return undefined;
  // Blocked people never alert: not in a one-to-one chat, not in a group.
  if (state.blocked?.includes(rumor.pubkey) || state.blocked?.includes(conversationId)) return undefined;
  if (nowSeconds() - rumor.created_at > MAX_AGE_SECONDS) return undefined;
  // Muted chats stay quiet, except for messages that @mention the user.
  if (state.muted.includes(conversationId) && !mentionsPubkey(rumor.content, state.me)) return undefined;

  const isRoom = buzzGroup || conversationId.includes(',');
  const known = buzzGroup || state.known.includes(rumor.pubkey);
  const sender = nameOf(state, rumor.pubkey);
  const url = conversationRoute(conversationId);
  const icon = pictureOf(state, buzzGroup ? conversationId : rumor.pubkey) ?? pictureOf(state, rumor.pubkey);
  const roomName = buzzGroup
    ? state.names[conversationId]?.name || 'Group'
    : rumor.tags.find(([name]) => name === 'subject')?.[1]?.trim() || 'Group chat';

  if (isBuzz(rumor)) {
    if (!known && !state.buzzFromStrangers) return undefined;
    return {
      tag: conversationId,
      title: isRoom ? `🐝 ${roomName}` : `🐝 ${sender}`,
      line: isRoom ? `${sender}: BUZZ!!!` : 'BUZZ!!!',
      url,
      icon,
      buzz: true,
      at: rumor.created_at,
    };
  }

  // Message requests stay quiet, like in the app.
  if (!known || isGroupJoin(rumor)) return undefined;

  if (rumor.kind === CALL_OFFER_KIND) {
    if (isRoom) return undefined;
    const kind = isVideoCall(rumor) ? 'video' : 'voice';
    const ringing = nowSeconds() - rumor.created_at <= RING_SECONDS;
    return {
      tag: conversationId,
      title: sender,
      line: ringing ? `📞 Incoming nostr.buzz ${kind} call` : `Missed nostr.buzz ${kind} call`,
      url,
      icon,
      buzz: ringing,
      callId: ringing ? parseCallOffer(rumor)?.callId : undefined,
      at: rumor.created_at,
    };
  }

  let text: string;
  if (rumor.kind === DM_KIND.chat || rumor.kind === DM_KIND.file) {
    text = state.previews ? readableMentions(messagePreview(rumor), (pubkey) => nameOf(state, pubkey)) : 'New message';
  } else if (rumor.kind === DM_KIND.reaction && !isRoom) {
    const emoji = rumor.content.trim();
    if (emoji === '-') return undefined;
    text = state.previews ? `Reacted ${!emoji || emoji === '+' ? '👍' : [...emoji].slice(0, 8).join('')}` : 'New reaction';
  } else {
    return undefined;
  }
  if (!text) return undefined;

  return {
    tag: conversationId,
    title: isRoom ? roomName : sender,
    line: isRoom ? `${sender}: ${text}` : text,
    url,
    icon,
    at: rumor.created_at,
  };
}

/* ------------------------------- notifications ------------------------------ */

async function showAlert(alert: Alert, ref: MessageAlertRef): Promise<void> {
  // Stack the latest lines of a chat into one notification, like native messengers.
  const existing = await self.registration.getNotifications({ tag: alert.tag });
  if (!alert.callId && !alert.quietUpdate && await alreadyRead(ref)) return;
  const latest = await pushGet('state');
  if (!latest?.enabled || latest.me !== ref.owner ||
      (!alert.callId && !alert.quietUpdate && ref.at && ref.room && covers(latest.read?.[ref.room] ?? 0, latest.readIds?.[ref.room], ref.at, ref.envelope))) return;
  const previous = (existing[0]?.data as NotificationData | undefined)?.lines ?? [];
  const lines = alert.buzz ? [alert.line] : [...previous, alert.line.slice(0, 240)].slice(-5);

  const options: RichNotificationOptions = {
    body: lines.join('\n'),
    icon: alert.icon ?? ICON,
    badge: BADGE,
    tag: alert.tag,
    renotify: !alert.quietUpdate,
    silent: alert.quietUpdate || !alert.sound,
    requireInteraction: !!alert.callId,
    ...(alert.callId ? { actions: CALL_ACTIONS } : {}),
    timestamp: (alert.at ?? nowSeconds()) * 1000,
    data: { url: alert.url, lines, callId: alert.callId, owner: ref.owner, at: ref.at, envelope: ref.envelope } satisfies NotificationData,
    ...(alert.buzz && alert.sound && !alert.quietUpdate ? { vibrate: alert.callId ? CALL_VIBRATION : BUZZ_VIBRATION } : {}),
  };
  await self.registration.showNotification(alert.title, options);

  if (alert.quietUpdate) return;
  const badge = ((await pushGet('badge')) ?? 0) + 1;
  await pushSet('badge', badge);
  await setBadge(badge);

  // Keep ringing for a while, as long as the call is still waiting on screen.
  for (let i = 0; alert.callId && i < RING_REPEATS; i++) {
    await new Promise((resolve) => setTimeout(resolve, RING_REPEAT_MS));
    const shown = await self.registration.getNotifications({ tag: alert.tag });
    const waiting = shown.some((item) => (item.data as NotificationData | undefined)?.callId === alert.callId);
    if (!waiting || nowSeconds() - (alert.at ?? 0) > RING_SECONDS) break;
    await self.registration.showNotification(alert.title, options);
  }
}

/** Nothing to tell the user. On WebKit a push still has to show something, so make it brief. */
async function quiet(): Promise<void> {
  if (!mustAlwaysShow) return;
  await self.registration.showNotification('nostr.buzz', { body: 'Up to date', tag: QUIET_TAG, silent: true, icon: ICON });
  await new Promise((resolve) => setTimeout(resolve, 120));
  for (const notification of await self.registration.getNotifications({ tag: QUIET_TAG })) notification.close();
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

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;
  const data = event.notification.data as NotificationData | undefined;
  const url = safeNotificationPath(data?.url) ?? '/';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const client = windows.find((item) => item.focused) ?? windows.find((item) => item.visibilityState === 'visible') ?? windows[0];
      if (client) {
        client.postMessage({ type: 'navigate', url } satisfies WorkerMessage);
        await client.focus().catch(() => undefined);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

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
      const { zapIssuers, zapRelays, ...body } = current.body;
      const trusted = zapIssuers?.filter(key => latest.zapIssuers?.includes(key));
      await fetch(`${registration.server}/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, ...(trusted?.length && zapRelays?.length ? { zapIssuers: trusted, zapRelays } : {}),
          subscription: subscription.toJSON() }),
      });
    })().catch((error: unknown) => console.debug('Could not renew push subscription', error)),
  );
});
