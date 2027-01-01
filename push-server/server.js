/**
 * nostr.buzz push server.
 *
 * Watches Nostr relays for gift wraps (kind 1059) and legacy DMs (kind 4) addressed to
 * registered pubkeys and forwards them, still encrypted, as Web Push messages. The service
 * worker on the device decrypts DMs. Devices may also subscribe to public zap receipts
 * from their Lightning provider. Lightning address callbacks separately receive payer comments.
 *
 * It must run as one always-on process (it keeps relay WebSockets open).
 */
import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { decode as decodeBolt11 } from 'light-bolt11-decoder';
import { generateSeedWords } from 'nostr-tools/nip06';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import webpush from 'web-push';
import { declarativeCallPush, isApplePush } from './declarative-push.js';
import { sendToProvider } from './web-push-delivery.js';
import { isNativeEndpoint, nativeNotice, openApns } from './apns.js';
import { appAddress, callData, callReceipts, callReplies, isAppEndpoint, isCallAddress, noticeData, openFcm } from './fcm.js';
import { COMMENT_LIMIT, MAX_REFS, openReceivedMessages } from './received-messages.js';
import { openDmReads, ReadCapacityError } from './dm-reads.js';
import { QuietWebSocket, SUPPORTER_OWNER, syncSupporterHistory } from './supporters.js';
import { BRAINSTORM, GAME_KIND, GAME_RELAYS, MAX_GAME_EVENTS, openGames, parseStart, rankOf, replayGame } from './games.js';
import { SimplePool } from 'nostr-tools/pool';
import { publishZap } from './zap-delivery.js';
import { networkOf, openBudget } from './network.js';
import { provesSparkKey } from './spark-proof.js';
import { openSocialPush, socialRegistration } from './social-push.js';
import { addReminder, cancelReminder, reminderPayload, takeDue } from './reminders.js';
import { openInvites } from './invites.js';
import { openLive } from './live.js';
import { openMetrics } from './metrics.js';
import { drawCard } from './card-image.js';
import { iconLinks, oembedLink, oembedOf, postOf, readOembed, readPost } from './link-sites.js';
import { APP_HASH, appPolicy, openWebxdc } from './webxdc.js';
import { openShareCards } from './share-cards.js';

/* --------------------------------- settings -------------------------------- */

const PORT = Number(process.env.PORT ?? 8787);
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? './data');
const VAPID_SUBJECT = process.env.VAPID_SUBJECT ?? 'https://nostr.buzz';
/** Comma separated origins allowed to call the API, or "*". */
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? '*').split(',').map((s) => s.trim()).filter(Boolean);
/** Set to 1 only for local testing: allows ws:// relays and private addresses. */
const ALLOW_PRIVATE = process.env.ALLOW_PRIVATE === '1';

const MAX_SUBSCRIPTIONS = Number(process.env.MAX_SUBSCRIPTIONS ?? 50_000);
const MAX_WATCH = 200;
const MAX_RELAYS = 8;
const MAX_ZAP_ISSUERS = 4;
const ZAP_WINDOW_SECONDS = 300;
const MESSAGE_WINDOW_SECONDS = 30 * 60;
/** How long a call rings (src/lib/calls/roomKeys.ts). */
const ROOM_RING_SECONDS = 45;
const ZAP_CATCHUP_LIMIT = 32;
const DEFAULT_RECEIPT_RELAY = 'wss://relay.dreamith.to/';
const ZAP_RELAYS = [DEFAULT_RECEIPT_RELAY, 'wss://relay.ditto.pub/', 'wss://relay.damus.io/', 'wss://nos.lol/', 'wss://relay.primal.net/'];
const MAX_BODY = 64 * 1024;
/** Web Push payloads are capped near 4 KB; bigger events are fetched by the device. */
const MAX_INLINE_EVENT = 3400;
/** How often each relay connection proves it is still alive. */
const ALIVE_EVERY_MS = 45_000;
const ALIVE_TIMEOUT_MS = 15_000;
const ZERO_ID = '0'.repeat(64);
/** How often to look again at a relay whose domain does not exist. */
const DEAD_RELAY_RETRY_MS = 10 * 60 * 1000;
const TWO_DAYS = 2 * 24 * 60 * 60;
const SEEN_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const IGNORE_TTL_MS = 10 * 60 * 1000;
const STALE_SUBSCRIPTION_MS = 60 * 24 * 60 * 60 * 1000;

/**
 * Optional TURN relay for calls (coturn with `use-auth-secret`). TURN_URLS is a comma
 * separated list such as "turn:turn.example.com:3478,turns:turn.example.com:5349".
 */
const TURN_URLS = (process.env.TURN_URLS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const TURN_SECRET = process.env.TURN_SECRET ?? '';
const STUN_URLS = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];

/**
 * Optional: the app's address, such as "https://nostr.buzz". When set, call invitations to
 * iPhones, iPads and Safari are sent as Declarative Web Push, so the system shows a plain
 * "Incoming call" even when the app's service worker does not run. See declarative-push.js.
 */
const DECLARATIVE_PUSH_URL = (process.env.DECLARATIVE_PUSH_URL ?? '').trim();

/** Optional: MediaMTX's API, such as "http://live:9997", for live video sent from the app (live.js). */
const LIVE_API = (process.env.LIVE_API ?? '').trim().replace(/\/$/, '');

const HEX64 = /^[0-9a-f]{64}$/;
const historyReaderPubkey = (process.env.WALLET_HOST_HISTORY_PUBKEY ?? '').trim();
if (historyReaderPubkey && !HEX64.test(historyReaderPubkey)) throw new Error('Invalid WALLET_HOST_HISTORY_PUBKEY.');
// A privileged signature must name the operator-configured origin, independent of forwarded headers.
const historyHostBase = (process.env.PUBLIC_URL || `https://${process.env.VIRTUAL_HOST || 'push.nostr.buzz'}`).replace(/\/$/, '');
/** Only real browser push services may be used as endpoints (prevents SSRF). */
const PUSH_HOSTS = [
  'fcm.googleapis.com',
  'push.services.mozilla.com',
  'push.apple.com',
  'notify.windows.com',
  ...(process.env.EXTRA_PUSH_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
];

const log = (...args) => console.log(new Date().toISOString(), ...args);

/* --------------------------------- storage --------------------------------- */

fs.mkdirSync(DATA_DIR, { recursive: true });
const SUBS_FILE = path.join(DATA_DIR, 'subscriptions.json');
const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

function writeJsonAtomic(file, value, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode });
  fs.renameSync(tmp, file);
}

/**
 * A run that never reached shutdown() crashed or was killed. Docker restarts it within
 * seconds, so /health lists those restarts for the health check workflow to report.
 */
const RUN_FILE = path.join(DATA_DIR, 'run-state.json');
const STARTED_AT = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const crashes = (() => {
  const previous = readJson(RUN_FILE);
  const kept = (Array.isArray(previous?.crashes) ? previous.crashes : [])
    .filter(at => typeof at === 'string' && Date.now() - Date.parse(at) < 30 * 24 * 60 * 60_000);
  if (previous?.running === true) kept.push(STARTED_AT);
  return kept.slice(-10);
})();
function saveRunState(running) {
  try {
    writeJsonAtomic(RUN_FILE, { running, crashes }, 0o600);
  } catch (error) {
    log('Could not save the run state', error);
  }
}
saveRunState(true);
if (crashes.at(-1) === STARTED_AT) log('The last run crashed or was killed: its error is above in this log.');

function loadVapid() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  }
  const stored = readJson(VAPID_FILE);
  if (stored?.publicKey && stored?.privateKey) return stored;
  const keys = webpush.generateVAPIDKeys();
  writeJsonAtomic(VAPID_FILE, keys, 0o600);
  log('Generated new VAPID keys in', VAPID_FILE, '(keep this file: losing it breaks every subscription)');
  return keys;
}

const vapid = loadVapid();
webpush.setVapidDetails(VAPID_SUBJECT, vapid.publicKey, vapid.privateKey);
/** For the iPhone app. Off without Apple's key (ios/README.md). */
const sendNative = (() => {
  try {
    return openApns({ key: process.env.APNS_KEY, keyId: process.env.APNS_KEY_ID, teamId: process.env.APNS_TEAM_ID });
  } catch {
    log("APNS_KEY can't be read: iPhone app notifications are off.");
    return undefined;
  }
})();
/** Calls and notifications for the Android app. Off without Firebase's key (android/README.md). */
const sendCall = (() => {
  try {
    return openFcm(process.env.FCM_KEY);
  } catch {
    log("FCM_KEY can't be read: Android app notifications and calls are off.");
    return undefined;
  }
})();

/** Which phones said they got a call (POST /call-seen). */
const receipts = callReceipts();
/** What their callers wait to hear (POST /call-state). */
const replies = callReplies();

/**
 * Device token -> owner, push endpoint and keys, DM watches, optional zap issuers
 * and receipt relays, last successful receipt IDs and registration time.
 * The token is a random secret made by the device; it is the only credential.
 */
const subs = new Map();
for (const sub of readJson(SUBS_FILE) ?? []) {
  if (sub && HEX64.test(sub.token)) subs.set(sub.token, sub);
}

let saveTimer;
function saveSubs() {
  saveTimer ??= setTimeout(() => {
    saveTimer = undefined;
    try {
      writeJsonAtomic(SUBS_FILE, [...subs.values()], 0o600);
    } catch (error) {
      log('Could not save subscriptions', error);
    }
  }, 1000);
}

/* ------------------------------- relay watching ----------------------------- */

/** pubkey -> Set<token> of devices that want gift wraps for it. */
let watchers = new Map();
/** owner pubkey -> Set<token> of devices that want legacy kind 4 DMs. */
let legacyWatchers = new Map();
/** Owner -> opted-in device tokens. Group keys are never added here. */
let zapWatchers = new Map();
/** Receipt id -> devices with pending or successful delivery, until the receipt expires. */
const zapDeliveries = new Map();
/** event id -> first seen (ms). */
const seen = new Map();
/** Marks an event that should not be forwarded to any device. */
const EVERYONE = '*';
/** event id -> { owner, at }: wraps a user published themselves; their devices skip them. */
const ignored = new Map();
/** A focused device acknowledged this envelope before the push handoff. Never shared between subscriptions. */
const foregroundHandled = new WeakMap();
/** url -> RelayConnection */
const relays = new Map();

function sameSet(a, b) {
  return a.size === b.size && [...a].every(value => b.has(value));
}

class RelayConnection {
  constructor(url) {
    this.url = url;
    this.social = socialPush.channel(url);
    this.pubkeys = new Set();
    this.legacy = new Set();
    this.zapOwners = new Set();
    this.zapIssuers = new Set();
    this.zapGeneration = 0;
    /** Targets whose stored history we have already skipped on this relay. */
    this.primed = new Set();
    this.requestedGift = new Set();
    this.requestedLegacy = new Set();
    /** Subscriptions this relay will never serve (login required, or kind not allowed). */
    this.refused = { gift: false, legacy: false, zap: false };
    this.generation = 0;
    this.eose = { gift: false, legacy: false };
    this.backoff = 1000;
    this.closed = false;
    void this.connect();
  }

  async connect() {
    if (this.closed) return;
    try {
      if (!(await isPublicHost(new URL(this.url).hostname))) throw new Error('private address');
      if (this.closed) return;
      const ws = new WebSocket(this.url);
      this.ws = ws;
      ws.addEventListener('open', () => {
        this.backoff = 1000;
        this.reportedGone = false;
        this.subscribe();
        this.subscribeZaps();
        this.social.open(ws);
        this.startAliveChecks(ws);
      });
      ws.addEventListener('message', (message) => {
        if (!this.closed && ws === this.ws) this.onMessage(message.data);
      });
      ws.addEventListener('close', () => this.retry(ws));
      ws.addEventListener('error', () => this.retry(ws));
    } catch (error) {
      // A domain that does not exist will not come back soon: check rarely, and say so once.
      const gone = error?.code === 'ENOTFOUND';
      if (!gone || !this.reportedGone) log('Relay', this.url, gone ? 'does not exist; checking every 10 minutes' : `unavailable: ${error.message}`);
      this.reportedGone = gone;
      if (gone) this.backoff = DEAD_RELAY_RETRY_MS;
      this.retry(this.ws);
    }
  }

  /**
   * Some relays drop idle connections without closing them. Ask a tiny question now and
   * then; no answer in time means the connection is dead, so open a new one.
   */
  startAliveChecks(ws) {
    clearInterval(this.aliveTimer);
    this.awaitingAlive = 0;
    this.aliveTimer = setInterval(() => {
      if (ws !== this.ws || ws.readyState !== WebSocket.OPEN) return;
      if (this.awaitingAlive && Date.now() - this.awaitingAlive > ALIVE_TIMEOUT_MS) {
        log('Relay', this.url, 'stopped answering; reconnecting');
        this.retry(ws);
        return;
      }
      this.awaitingAlive = Date.now();
      ws.send(JSON.stringify(['REQ', 'alive', { ids: [ZERO_ID], limit: 1 }]));
    }, ALIVE_EVERY_MS);
  }

  retry(ws) {
    if (this.closed || ws !== this.ws || this.retryTimer) return;
    this.social.disconnect();
    clearInterval(this.aliveTimer);
    try {
      ws?.close();
    } catch {
      // Already closed.
    }
    this.ws = undefined;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.connect();
    }, this.backoff);
    this.backoff = this.backoff >= DEAD_RELAY_RETRY_MS ? this.backoff : Math.min(this.backoff * 2, 30_000);
  }

  setTargets({ pubkeys, legacy, zapOwners, zapIssuers, socialOwners }) {
    this.social.setOwners(socialOwners, this.ws);
    const same = sameSet(this.pubkeys, pubkeys) && sameSet(this.legacy, legacy);
    this.pubkeys = pubkeys;
    this.legacy = legacy;
    if (!same) this.subscribe();
    if (!sameSet(this.zapOwners, zapOwners) || !sameSet(this.zapIssuers, zapIssuers)) {
      this.zapOwners = zapOwners;
      this.zapIssuers = zapIssuers;
      this.subscribeZaps();
    }
  }

  subscribeZaps() {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (this.zapGeneration) ws.send(JSON.stringify(['CLOSE', `zap${this.zapGeneration}`]));
    if (!this.zapOwners.size || this.refused.zap) return;
    this.zapGeneration++;
    this.zapRemaining = ZAP_CATCHUP_LIMIT;
    ws.send(JSON.stringify(['REQ', `zap${this.zapGeneration}`, {
      kinds: [9735], authors: [...this.zapIssuers], '#p': [...this.zapOwners],
      since: Math.floor(Date.now() / 1000) - ZAP_WINDOW_SECONDS, limit: ZAP_CATCHUP_LIMIT,
    }]));
  }

  /**
   * Gift wraps and legacy DMs go in separate subscriptions: a relay that refuses one kind
   * (several refuse kind 4) still serves the other.
   */
  subscribe() {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (this.generation > 0) {
      ws.send(JSON.stringify(['CLOSE', `buzz${this.generation}`]));
      ws.send(JSON.stringify(['CLOSE', `buzz${this.generation}l`]));
    }
    this.generation++;
    this.eose = { gift: false, legacy: false };
    const now = Math.floor(Date.now() / 1000);
    // Gift wraps carry a timestamp up to two days in the past (NIP-59).
    if (this.pubkeys.size > 0 && !this.refused.gift) {
      this.requestedGift = new Set(this.pubkeys);
      ws.send(JSON.stringify(['REQ', `buzz${this.generation}`, { kinds: [1059], '#p': [...this.pubkeys], since: now - TWO_DAYS - 3600 }]));
    }
    if (this.legacy.size > 0 && !this.refused.legacy) {
      this.requestedLegacy = new Set([...this.legacy].map((p) => `4:${p}`));
      ws.send(JSON.stringify(['REQ', `buzz${this.generation}l`, { kinds: [4], '#p': [...this.legacy], since: now - 300 }]));
    }
  }

  onMessage(data) {
    if (typeof data !== 'string') return;
    if (data.length > 256 * 1024 && !this.social.acceptLargeFrame(data)) return;
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (!Array.isArray(message)) return;
    if (typeof message[1] === 'string' && message[1].startsWith('social')) {
      this.social.message(message);
      return;
    }
    if (message[1] === 'alive') {
      if (message[0] === 'EOSE' || message[0] === 'CLOSED') {
        this.awaitingAlive = 0;
        if (message[0] === 'EOSE') this.ws?.send(JSON.stringify(['CLOSE', 'alive']));
      }
      return;
    }
    let which;
    if (this.pubkeys.size && message[1] === `buzz${this.generation}`) which = 'gift';
    if (this.legacy.size && message[1] === `buzz${this.generation}l`) which = 'legacy';
    if (this.zapOwners.size && message[1] === `zap${this.zapGeneration}`) which = 'zap';
    if (!which) return;
    if (message[0] === 'CLOSED') {
      const reason = String(message[2] ?? '');
      if (reason.startsWith('auth-required')) {
        // Only the recipient can read this relay; the sender's app notifies us directly instead.
        if (!this.refused[which]) log('Relay', this.url, `needs login to read ${which} events`);
        this.refused[which] = true;
        return;
      }
      if (/bad req|invalid|not allowed|blocked|restricted|unsupported/i.test(reason)) {
        // The relay will never accept this request; asking again would only loop.
        if (!this.refused[which]) log('Relay', this.url, `refuses ${which} subscription:`, reason.slice(0, 80));
        this.refused[which] = true;
        return;
      }
      log('Relay', this.url, `closed ${which} subscription:`, reason.slice(0, 80));
      setTimeout(() => {
        if (this.closed) return;
        if (which === 'zap') {
          if (message[1] === `zap${this.zapGeneration}`) this.subscribeZaps();
        } else this.subscribe();
      }, 5000);
      return;
    }
    if (which === 'zap') {
      if (message[0] === 'EOSE') this.zapRemaining = Infinity;
      if (message[0] === 'EVENT' && this.zapRemaining > 0 && forwardZap(message[2], this.url)) {
        this.zapRemaining--;
      }
      return;
    }
    if (message[0] === 'EOSE') {
      this.eose[which] = true;
      for (const key of which === 'gift' ? this.requestedGift : this.requestedLegacy) this.primed.add(key);
      return;
    }
    if (message[0] === 'EVENT' && message[2]?.kind === (which === 'gift' ? 1059 : 4)) this.onEvent(message[2]);
  }

  onEvent(event) {
    // Stored events replayed when we first ask about a pubkey are history, not news.
    const legacy = event?.kind === 4;
    const caughtUp = legacy ? this.eose.legacy : this.eose.gift;
    forwardEvent(event, [this.url], (p) => caughtUp || this.primed.has(legacy ? `4:${p}` : p));
  }

  close() {
    this.closed = true;
    this.social.disconnect();
    clearTimeout(this.retryTimer);
    clearInterval(this.aliveTimer);
    try {
      this.ws?.close();
    } catch {
      // Already closed.
    }
  }
}

/**
 * Send an event to every device watching one of its recipients, once.
 * `isFresh` filters out recipients for whom it is replayed history.
 */
function forwardEvent(event, sourceRelays, isFresh = () => true, hint) {
  if (!event || typeof event !== 'object' || !HEX64.test(event.id) || !Array.isArray(event.tags)) return false;
  if (event.kind !== 1059 && event.kind !== 4) return false;
  // Story slides, view receipts and posts for subscribers share inbox relays with chats and never request a DM alert.
  if (event.kind === 1059 && event.tags.some(tag => Array.isArray(tag) && tag[0] === 'k' && (tag[1] === '1' || tag[1] === '19' || tag[1] === '15750'))) return false;
  const receivedAt = Date.now();
  const now = Math.floor(receivedAt / 1000);
  if (event.kind === 4 && event.created_at < now - MESSAGE_WINDOW_SECONDS) return false;
  if (seen.has(event.id)) return false;
  const targets = event.tags.filter((tag) => Array.isArray(tag) && tag[0] === 'p' && HEX64.test(tag[1])).map((tag) => tag[1]);
  const wanted = targets.filter((p) => (event.kind === 4 ? legacyWatchers.has(p) : watchers.has(p)));
  if (wanted.length === 0) return false;
  if (!verifyEvent(event)) return false;
  const expiryTag = event.tags.find(tag => tag[0] === 'expiration')?.[1];
  const expiry = expiryTag && /^\d+$/.test(expiryTag) ? Number(expiryTag) : undefined;
  if (expiry !== undefined && expiry <= now) return false;
  // Short-lived gift wraps can arrive while a relay is still replaying its backlog.
  // The deadline is signed, and the encrypted contents stay on the recipient's device.
  const urgent = event.kind === 1059 && expiry !== undefined && event.created_at <= now + 60 &&
    expiry > event.created_at && expiry - event.created_at <= 60;
  seen.set(event.id, Date.now());
  const fresh = urgent ? wanted : wanted.filter(isFresh);
  if (fresh.length === 0) return false;
  const tokens = new Set();
  for (const p of fresh) {
    for (const token of (event.kind === 4 ? legacyWatchers : watchers).get(p) ?? []) tokens.add(token);
  }
  const skipOwner = ignored.get(event.id)?.owner;
  if (skipOwner === EVERYONE) return false;
  const payload = eventPayload(event, sourceRelays, hint === 'silent');
  for (const token of tokens) {
    const sub = subs.get(token);
    if (!sub || sub.owner === skipOwner) continue;
    // A legacy DM the user sent to themselves needs no alert.
    if (event.kind === 4 && event.pubkey === sub.owner) continue;
    if (dmReads.hasRead(sub.owner, event.id)) continue;
    const dispatch = () => {
      const current = subs.get(token);
      const ignore = ignored.get(event.id)?.owner;
      if (current?.owner !== sub.owner || current.endpoint !== sub.endpoint || ignore === EVERYONE || ignore === sub.owner ||
          !(event.kind === 4 ? current.legacy && fresh.includes(current.owner) : fresh.some(p => current.watch.includes(p))) ||
          foregroundHandled.get(current)?.get(event.id) > Date.now() || dmReads.hasRead(sub.owner, event.id)) return;
      const expiresAt = (event.kind === 4 ? Math.min(now, event.created_at) : now) + MESSAGE_WINDOW_SECONDS;
      const ttl = Math.min(expiresAt, expiry ?? expiresAt) - Math.floor(Date.now() / 1000);
      if (ttl <= 0) return;
      // The sender's app says this short-lived wrap is a call invitation (the server cannot
      // read it). Only then is a ready-made "Incoming call" safe to attach: a hang-up
      // travels the same way and must never ring.
      const declarative = DECLARATIVE_PUSH_URL && urgent && hint === 'call-offer' && (isApplePush(current.endpoint) || isAppEndpoint(current.endpoint))
        ? declarativeCallPush(payload, DECLARATIVE_PUSH_URL) : undefined;
      const push = () => deliver(current, declarative ?? payload, ttl, { kind: urgent ? 'urgent' : 'message', receivedAt, ...(declarative && { call: event.id }) });
      const call = urgent && sendCall && current.calls ? callData(event) : undefined;
      if (call) void ringApp(current, call, ttl, receivedAt, hint === 'call-offer').then(rang => { if (!rang) void push(); });
      else void push();
    };
    if (urgent) dispatch();
    else setTimeout(dispatch, 1500).unref(); // An open chat can acknowledge ordinary messages first.
  }
  return true;
}

/** `silent`: the sender's app says the message was sent quietly. */
function eventPayload(event, relays, silent = false) {
  const quiet = silent && { silent: 1 };
  const inline = JSON.stringify({ t: 'e', e: event, ...quiet });
  if (Buffer.byteLength(inline) <= MAX_INLINE_EVENT) return inline;
  return JSON.stringify({ t: 'r', id: event.id, r: relays.slice(0, 3), ...quiet });
}

function forwardZap(event, relay) {
  const now = Math.floor(Date.now() / 1000);
  if (event?.kind !== 9735 || typeof event.id !== 'string' || !HEX64.test(event.id) || !Number.isSafeInteger(event.created_at) ||
      event.created_at < now - ZAP_WINDOW_SECONDS || event.created_at > now + 60 || !Array.isArray(event.tags)) return false;
  const recipients = event.tags.filter(tag => tag?.[0] === 'p');
  if (recipients.length !== 1 || !event.tags.some(tag => tag?.[0] === 'bolt11' && tag[1]) ||
      !event.tags.some(tag => tag?.[0] === 'description' && tag[1])) return false;
  const owner = recipients[0][1];
  const previous = zapDeliveries.get(event.id);
  const devices = [];
  for (const token of zapWatchers.get(owner) ?? []) {
    const sub = subs.get(token);
    // Settings can change before the debounced relay refresh. Check the current owner,
    // issuer and relay for each device, including the source of a large receipt pointer.
    if (sub?.owner === owner && sub.zapIssuers?.includes(event.pubkey) && sub.zapRelays?.includes(relay) &&
        !previous?.tokens.has(token) && !sub.recentZaps?.includes(event.id)) devices.push(sub);
  }
  if (!devices.length || !verifyEvent(event)) return false;
  // The receipt publisher signs the payer tag. The device also checks the inner
  // signed request (including older receipts without a payer tag).
  if (event.tags.some(tag => tag[0] === 'P' && tag[1] === owner)) return false;
  const deliveries = previous ?? { until: event.created_at + ZAP_WINDOW_SECONDS, tokens: new Set() };
  zapDeliveries.set(event.id, deliveries);
  const payload = eventPayload(event, [relay]);
  for (const sub of devices) {
    deliveries.tokens.add(sub.token);
    void deliver(sub, payload, Math.max(0, Math.min(ZAP_WINDOW_SECONDS, event.created_at + ZAP_WINDOW_SECONDS - now)), { kind: 'zap', receivedAt: Date.now() }).then(ok => {
      if (!ok) {
        deliveries.tokens.delete(sub.token);
        return;
      }
      const current = subs.get(sub.token);
      if (current?.owner === owner && current.endpoint === sub.endpoint && current.zapIssuers?.includes(event.pubkey)) {
        // Keep just IDs for recent deliveries across process restarts.
        current.recentZaps = [...(current.recentZaps ?? []), event.id].slice(-2 * ZAP_CATCHUP_LIMIT);
        saveSubs();
      }
    });
  }
  return true;
}

/**
 * How long recent pushes took, per kind. `waitMs` is from this server first seeing the event
 * to handing it to the phone's push provider (ordinary messages wait on purpose, see
 * forwardEvent). `providerMs` is the provider's answer time: it accepted the push, which is
 * not yet the phone showing it. Only counts and durations are kept, no ids.
 */
const pushTimings = new Map();
function pushEntry(kind) {
  let entry = pushTimings.get(kind);
  if (!entry) pushTimings.set(kind, (entry = { sent: 0, failed: 0, retried: 0, wait: [], provider: [] }));
  return entry;
}

function recordPush(kind, waitMs, providerMs, ok) {
  const entry = pushEntry(kind);
  if (ok) entry.sent++; else entry.failed++;
  entry.wait.push(waitMs);
  if (ok) entry.provider.push(providerMs);
  if (entry.wait.length > 500) entry.wait.shift();
  if (entry.provider.length > 500) entry.provider.shift();
}

function pushStats() {
  const summary = (values) => {
    if (!values.length) return undefined;
    const sorted = [...values].sort((a, b) => a - b);
    const at = (p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
    return { n: sorted.length, p50: at(0.5), p95: at(0.95) };
  };
  return Object.fromEntries([...pushTimings].map(([kind, entry]) =>
    [kind, { sent: entry.sent, failed: entry.failed, retried: entry.retried, waitMs: summary(entry.wait), providerMs: summary(entry.provider) }]));
}

/**
 * A call invitation is only worth something while the phone can still ring. When the push
 * provider is slow or answers with a temporary error, try again quickly instead of dropping
 * the call: each attempt gets a short deadline, with a short pause before the next.
 */
const URGENT_ATTEMPT_MS = 5000;
const URGENT_RETRY_AFTER_MS = [300, 1000];

/** When each phone was last told that someone is calling. */
const offeredAt = new Map();
setInterval(() => {
  for (const [address, at] of offeredAt) if (at < Date.now() - 60_000) offeredAt.delete(address);
}, 60_000).unref();

/** Hands a call to the Android app, which rings by itself. False: the browser has to tell the user. */
async function ringApp(sub, data, ttl, receivedAt, offer) {
  const handedAt = Date.now();
  // Answered, declined or over: only urgent for a phone that may be ringing now.
  const quiet = !offer && !(offeredAt.get(sub.calls) > handedAt - ROOM_RING_SECONDS * 1000);
  if (offer) offeredAt.set(sub.calls, handedAt);
  else receipts.settle(sub.calls);
  const message = offer ? { ...data, offer: '1' } : data;
  if (offer) receipts.open(sub.calls, data.id);
  let status;
  for (let attempt = 0; ; attempt++) {
    status = await sendCall(sub.calls, message, ttl, URGENT_ATTEMPT_MS, quiet);
    const pause = URGENT_RETRY_AFTER_MS[attempt];
    if (pause === undefined || !(status === 0 || status === 429 || status >= 500)) break;
    await new Promise(resolve => setTimeout(resolve, pause));
  }
  const ok = status >= 200 && status < 300;
  if (ok && offer) {
    receipts.expect(sub.calls, data.id, ttl, (left) => {
      if (subs.get(sub.token)?.calls === sub.calls) void sendCall(sub.calls, { ...message, now: String(Date.now()) }, left);
    });
  }
  recordPush('app-call', handedAt - receivedAt, Date.now() - handedAt, ok);
  if (ok) return true;
  log('App call failed', status);
  const current = subs.get(sub.token);
  if (status === 410 && current?.calls === sub.calls) {
    delete current.calls;
    saveSubs();
  }
  return false;
}

async function deliver(sub, payload, ttl = 60, trace) {
  const handedAt = Date.now();
  const urgent = trace?.kind === 'urgent';
  const done = (ok) => { if (trace) recordPush(trace.kind, handedAt - trace.receivedAt, Date.now() - handedAt, ok); };
  const app = isAppEndpoint(sub.endpoint);
  const native = app || isNativeEndpoint(sub.endpoint);
  const notice = native ? nativeNotice(payload, trace?.kind) : undefined;
  if (native && !notice) return true;
  for (let attempt = 0; ; attempt++) {
    try {
      const remaining = ttl - Math.floor((Date.now() - handedAt) / 1000);
      if (native) {
        const patience = urgent ? URGENT_ATTEMPT_MS : undefined;
        const address = app ? appAddress(sub.endpoint) : undefined;
        if (app && trace?.call) receipts.open(address, trace.call);
        const status = app ? await sendCall?.(address, noticeData(notice, trace?.call), Math.max(1, remaining), patience) ?? 503
          : await sendNative?.(sub.endpoint, notice, Math.max(1, remaining), patience) ?? 503;
        if (status < 200 || status >= 300) throw Object.assign(new Error(`${app ? 'Google' : 'Apple'} did not take it`), { statusCode: status });
        if (app && trace?.call) {
          receipts.expect(address, trace.call, remaining, (left) => {
            if (subs.get(sub.token)?.endpoint === sub.endpoint) void sendCall(address, noticeData(notice, trace.call), left);
          });
        }
        done(true);
        return true;
      }
      const request = webpush.generateRequestDetails({ endpoint: sub.endpoint, keys: sub.keys }, payload, {
        TTL: Math.max(1, remaining),
        urgency: 'high',
      });
      const status = await sendToProvider(request, Math.max(1, remaining), urgent ? URGENT_ATTEMPT_MS : undefined);
      if (status < 200 || status >= 300) throw Object.assign(new Error('Push provider unavailable'), { statusCode: status });
      done(true);
      return true;
    } catch (error) {
      const status = error?.statusCode;
      const gone = status === 404 || status === 410;
      // No answer (0), rate limiting and server errors can pass; a refusal of the request cannot.
      const temporary = status === undefined || status === 0 || status === 429 || status >= 500;
      const pause = URGENT_RETRY_AFTER_MS[attempt];
      if (urgent && !gone && temporary && pause !== undefined && Date.now() - handedAt + pause < (ttl - 2) * 1000 &&
          subs.get(sub.token)?.endpoint === sub.endpoint) {
        pushEntry(trace.kind).retried++;
        await new Promise(resolve => setTimeout(resolve, pause));
        continue;
      }
      done(false);
      if (gone && subs.get(sub.token)?.endpoint === sub.endpoint) {
        // The browser dropped this subscription.
        subs.delete(sub.token);
        saveSubs();
        scheduleRefresh();
      } else {
        log('Push failed', status ?? error?.message);
      }
      return false;
    }
  }
}

let refreshTimer;
function scheduleRefresh() {
  refreshTimer ??= setTimeout(() => {
    refreshTimer = undefined;
    refresh();
  }, 300);
}

/** Recompute who watches what, and bring relay connections in line. */
function refresh() {
  const nextWatchers = new Map();
  const nextLegacy = new Map();
  const nextZaps = new Map();
  const nextSocial = new Map();
  const perRelay = new Map();
  function relayTargets(url) {
    let entry = perRelay.get(url);
    if (!entry) {
      entry = { pubkeys: new Set(), legacy: new Set(), zapOwners: new Set(), zapIssuers: new Set(), socialOwners: new Set() };
      perRelay.set(url, entry);
    }
    return entry;
  }
  const add = (map, key, value) => {
    let set = map.get(key);
    if (!set) map.set(key, (set = new Set()));
    set.add(value);
  };

  for (const sub of subs.values()) {
    if (sub.socialRelays?.length) {
      add(nextSocial, sub.owner, sub.token);
      for (const url of sub.socialRelays) relayTargets(url).socialOwners.add(sub.owner);
    }
    for (const pubkey of sub.watch) add(nextWatchers, pubkey, sub.token);
    if (sub.legacy) add(nextLegacy, sub.owner, sub.token);
    for (const url of sub.relays) {
      const entry = relayTargets(url);
      for (const pubkey of sub.watch) entry.pubkeys.add(pubkey);
      if (sub.legacy) entry.legacy.add(sub.owner);
    }
    if (sub.zapIssuers?.length && sub.zapRelays?.length) {
      add(nextZaps, sub.owner, sub.token);
      for (const url of sub.zapRelays) {
        const entry = relayTargets(url);
        entry.zapOwners.add(sub.owner);
        for (const issuer of sub.zapIssuers) entry.zapIssuers.add(issuer);
      }
    }
  }
  watchers = nextWatchers;
  legacyWatchers = nextLegacy;
  zapWatchers = nextZaps;
  socialPush.setDevices(nextSocial);

  for (const [url, connection] of relays) {
    if (!perRelay.has(url)) {
      connection.close();
      relays.delete(url);
    }
  }
  for (const [url, targets] of perRelay) {
    let connection = relays.get(url);
    if (!connection) relays.set(url, (connection = new RelayConnection(url)));
    connection.setTargets(targets);
  }
}

/* --------------------------------- validation ------------------------------- */

const privateRanges = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
]) privateRanges.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
  // Addresses that carry an IPv4 one inside.
  ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['::ffff:0:0:0', 96]]) {
  privateRanges.addSubnet(address, prefix, 'ipv6');
}

function isPrivateAddress(address) {
  const family = net.isIP(address);
  if (family === 0) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return privateRanges.check(mapped[1], 'ipv4');
  return privateRanges.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

async function isPublicHost(hostname) {
  if (ALLOW_PRIVATE) return true;
  const host = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return !isPrivateAddress(host);
  const addresses = await dns.lookup(host, { all: true });
  return addresses.length > 0 && addresses.every(({ address }) => !isPrivateAddress(address));
}

function cleanRelay(value) {
  if (typeof value !== 'string' || value.length > 200) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'wss:' && !(ALLOW_PRIVATE && url.protocol === 'ws:')) return undefined;
    if (url.username || url.password) return undefined;
    const host = url.hostname.toLowerCase();
    if (!ALLOW_PRIVATE && (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.'))) {
      return undefined;
    }
    url.hash = '';
    url.search = '';
    return url.href;
  } catch {
    return undefined;
  }
}

function cleanEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2000) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;
    const host = url.hostname.toLowerCase();
    if (!PUSH_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

const isKey = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{16,200}$/.test(value);

/* ----------------------------------- HTTP ----------------------------------- */

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** ip -> { count, resetAt }: a small fixed-window rate limit. */
const hits = new Map();
function rateLimit(ip, most = 240) {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || entry.resetAt < now) {
    hits.set(ip, { count: 1, resetAt: now + 60_000 });
    return;
  }
  if (++entry.count > most) throw new HttpError(429, 'Too many requests');
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'Body too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
        resolve(value);
      } catch {
        reject(new HttpError(400, 'Invalid JSON'));
      }
    });
    request.on('error', () => reject(new HttpError(400, 'Bad request')));
  });
}

function requireSub(body) {
  if (!HEX64.test(body.token ?? '')) throw new HttpError(400, 'Invalid token');
  const sub = subs.get(body.token);
  if (!sub) throw new HttpError(404, 'Unknown device');
  return sub;
}

// One lock-screen test per device. The phone may suspend its page as soon as it locks.
const delayedCallTests = new Map();
const CALL_TEST_DELAY_SECONDS = 10;
/** Shorter than any proxy on the way gives up. */
const CALL_STATE_WAIT_MS = 20_000;

const routes = {
  'GET /health': () => ({ ok: true, subscriptions: subs.size, relays: relays.size, push: pushStats(), appCalls: receipts.counts(), started: STARTED_AT, crashes }),

  'GET /vapid': () => ({ key: vapid.publicKey }),

  /** Servers a call may use to connect two devices. TURN credentials expire after a day. */
  'GET /ice': () => {
    const iceServers = [{ urls: STUN_URLS }];
    if (TURN_URLS.length > 0 && TURN_SECRET) {
      const username = String(Math.floor(Date.now() / 1000) + 24 * 60 * 60);
      const credential = crypto.createHmac('sha1', TURN_SECRET).update(username).digest('base64');
      iceServers.push({ urls: TURN_URLS, username, credential });
    }
    return { iceServers };
  },

  'POST /subscribe': (body) => {
    const { token, owner, subscription } = body;
    if (!HEX64.test(token ?? '')) throw new HttpError(400, 'Invalid token');
    if (body.enabled === false) {
      removeSubscription(token);
      return { ok: true, watching: 0, relays: 0 };
    }
    if (typeof owner !== 'string' || !HEX64.test(owner)) throw new HttpError(400, 'Invalid owner');
    const endpoint = cleanEndpoint(subscription?.endpoint);
    if (!endpoint) throw new HttpError(400, 'Unsupported push endpoint');
    const app = isAppEndpoint(endpoint);
    const native = app || isNativeEndpoint(endpoint);
    if (native && !(app ? sendCall : sendNative)) throw new HttpError(503, `${app ? 'Android' : 'iPhone'} app notifications are off`);
    if (!native && (!isKey(subscription?.keys?.p256dh) || !isKey(subscription?.keys?.auth))) throw new HttpError(400, 'Invalid push keys');

    const watch = [...new Set((Array.isArray(body.watch) ? body.watch : []).filter((p) => HEX64.test(p)))].slice(0, MAX_WATCH);
    const relayList = [...new Set((Array.isArray(body.relays) ? body.relays : []).map(cleanRelay).filter(Boolean))].slice(0, MAX_RELAYS);
    const issuers = body.zapIssuers === undefined ? [] : body.zapIssuers;
    if (!Array.isArray(issuers) || issuers.length > MAX_ZAP_ISSUERS ||
        !issuers.every(key => typeof key === 'string' && HEX64.test(key))) throw new HttpError(400, 'Invalid zap issuers');
    const zapIssuers = [...new Set(issuers)];
    const requested = body.zapRelays === undefined ? ZAP_RELAYS : body.zapRelays;
    if (!Array.isArray(requested) || requested.length > MAX_RELAYS) throw new HttpError(400, 'Invalid zap relays');
    const normalized = requested.map(cleanRelay);
    if (normalized.includes(undefined)) throw new HttpError(400, 'Invalid zap relay');
    const zapRelays = new Set(zapIssuers.length ? normalized : []);
    if (zapRelays.size && zapIssuers.includes(zapPubkey) && !ZAP_RELAYS.some(url => zapRelays.has(url))) {
      zapRelays.add(DEFAULT_RECEIPT_RELAY);
    }
    const social = body.socialRelays === undefined ? [] : body.socialRelays;
    if (!Array.isArray(social) || social.length > MAX_RELAYS) throw new HttpError(400, 'Invalid social relays');
    const socialRelays = [...new Set(social.map(cleanRelay))];
    if (socialRelays.includes(undefined)) throw new HttpError(400, 'Invalid social relay');
    if ((!watch.length || !relayList.length) && !zapRelays.size && !socialRelays.length) {
      // A social-only device can opt out by clearing or omitting its social relays.
      if (subs.get(token)?.socialRelays?.length) {
        removeSubscription(token);
        return { ok: true, watching: 0, relays: 0 };
      }
      throw new HttpError(400, 'Nothing to watch');
    }
    if (!subs.has(token) && subs.size >= MAX_SUBSCRIPTIONS) throw new HttpError(503, 'Server is full');

    const prior = subs.get(token);
    subs.set(token, {
      token,
      owner,
      endpoint,
      ...(!native && { keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } }),
      ...((app || !native) && sendCall && isCallAddress(body.calls) && { calls: body.calls }),
      watch,
      relays: relayList,
      legacy: body.legacy === true,
      ...socialRegistration(subs, token, owner, endpoint, socialRelays),
      ...(zapRelays.size ? {
        zapIssuers, zapRelays: [...zapRelays],
        recentZaps: prior?.owner === owner && prior.endpoint === endpoint ? prior.recentZaps : undefined,
      } : {}),
      // Reminders belong to the device, whatever else it watches now.
      ...(prior?.reminders?.length ? { reminders: prior.reminders } : {}),
      seenAt: Date.now(),
    });
    const handled = prior?.owner === owner && prior.endpoint === endpoint && foregroundHandled.get(prior);
    if (handled) foregroundHandled.set(subs.get(token), handled);
    saveSubs();
    scheduleRefresh();
    return { ok: true, watching: watch.length, relays: relayList.length };
  },

  /** The Android app has a call, and says what became of it. Only the app knows its own address. */
  'POST /call-seen': (body) => {
    if (!isCallAddress(body.address) || typeof body.id !== 'string' || !HEX64.test(body.id)) throw new HttpError(400, 'Invalid receipt');
    const ok = receipts.got(body.address, body.id, body.result);
    if (ok) replies.tell(body.id, body.result);
    return { ok };
  },

  /** The caller waits here for the other phone to ring or decline. `had` is what it knows already. */
  'POST /call-state': async (body) => {
    if (typeof body.reply !== 'string' || !HEX64.test(body.reply)) throw new HttpError(400, 'Invalid reply');
    const state = await replies.next(body.reply, typeof body.had === 'string' ? body.had : '', CALL_STATE_WAIT_MS);
    if (state === undefined) throw new HttpError(404, 'No such call');
    return { state };
  },

  /** Google gave the app a new address while its page was closed. Knowing the old one proves it is the same phone. */
  'POST /call-address': (body) => {
    if (!isCallAddress(body.from) || !isCallAddress(body.to)) throw new HttpError(400, 'Invalid address');
    let moved = 0;
    for (const sub of subs.values()) {
      const app = isAppEndpoint(sub.endpoint) && appAddress(sub.endpoint) === body.from;
      if (app) sub.endpoint = sub.endpoint.slice(0, -body.from.length) + body.to;
      if (sub.calls === body.from) sub.calls = body.to;
      else if (!app) continue;
      moved++;
    }
    if (moved) saveSubs();
    return { ok: true, moved };
  },

  'POST /unsubscribe': (body) => {
    if (!HEX64.test(body.token ?? '')) throw new HttpError(400, 'Invalid token');
    removeSubscription(body.token);
    return { ok: true };
  },

  'POST /handled': (body) => {
    const sub = requireSub(body);
    if (body.owner !== sub.owner || typeof body.id !== 'string' || !HEX64.test(body.id)) throw new HttpError(400, 'Invalid acknowledgment');
    let recent = foregroundHandled.get(sub);
    if (!recent) foregroundHandled.set(sub, recent = new Map());
    if (recent.size >= 64) recent.delete(recent.keys().next().value);
    recent.set(body.id, Date.now() + 30_000);
    return { ok: true };
  },

  /** "I am about to publish these wraps myself: don't alert my own devices." */
  'POST /ignore': (body) => {
    const sub = requireSub(body);
    const ids = (Array.isArray(body.ids) ? body.ids : []).filter((id) => HEX64.test(id)).slice(0, 20);
    const at = Date.now();
    for (const id of ids) ignored.set(id, { owner: sub.owner, at });
    return { ok: true };
  },

  /**
   * "Never forward these events": housekeeping messages such as read receipts. The sender says so
   * before publishing. An event already seen is out in the open, so anyone could name it: too late.
   */
  'POST /quiet': (body) => {
    const ids = (Array.isArray(body.ids) ? body.ids : []).filter((id) => HEX64.test(id)).slice(0, 20);
    const at = Date.now();
    for (const id of ids) if (!seen.has(id)) ignored.set(id, { owner: EVERYONE, at });
    return { ok: true };
  },

  /**
   * The sender's app hands over a gift wrap it is publishing, so the recipient's devices
   * hear about it at once, even when it only lands on relays we cannot read.
   */
  'POST /notify': (body) => {
    const relayHints = [...new Set((Array.isArray(body.relays) ? body.relays : []).map(cleanRelay).filter(Boolean))].slice(0, 4);
    const event = body.event;
    if (!event || typeof event !== 'object' || event.kind !== 1059) throw new HttpError(400, 'Invalid event');
    if (typeof event.content !== 'string' || event.content.length > 64 * 1024) throw new HttpError(400, 'Invalid event');
    if (body.call === 'offer' && typeof body.reply === 'string' && HEX64.test(body.reply) && HEX64.test(event.id)) replies.open(event.id, body.reply);
    return { ok: true, forwarded: forwardEvent(event, relayHints, undefined, body.call === 'offer' ? 'call-offer' : body.silent === true ? 'silent' : undefined) };
  },

  /**
   * Wake this device at `at` (ms) for a reminder it keeps itself. Only the random id and
   * the time come here; the push then names the id and the device shows its own text.
   */
  'POST /remind': (body) => {
    const sub = requireSub(body);
    if (body.cancel === true) {
      if (typeof body.id !== 'string') throw new HttpError(400, 'Invalid reminder id');
      if (cancelReminder(sub, body.id)) saveSubs();
      return { ok: true };
    }
    try {
      addReminder(sub, body.id, body.at);
    } catch (error) {
      throw new HttpError(400, error.message);
    }
    saveSubs();
    return { ok: true };
  },

  'POST /test': async (body) => {
    const sub = requireSub(body);
    // `call` asks for a test that travels and rings like a real call invitation.
    const call = body.call === true;
    if (call && body.lockScreen === true) {
      if (typeof body.id !== 'string' || !/^[a-f0-9]{32}$/.test(body.id)) throw new HttpError(400, 'Invalid test id');
      const pending = delayedCallTests.get(sub.token);
      if (pending && pending.id !== body.id) throw new HttpError(429, 'A test call is already scheduled');
      if (!pending) {
        const timer = setTimeout(() => {
          delayedCallTests.delete(sub.token);
          const current = subs.get(sub.token);
          if (current?.owner === sub.owner && current.endpoint === sub.endpoint) {
            const payload = JSON.stringify({ t: 't', c: 1, id: body.id });
            const declarative = DECLARATIVE_PUSH_URL && (isApplePush(current.endpoint) || isAppEndpoint(current.endpoint))
              ? declarativeCallPush(payload, DECLARATIVE_PUSH_URL) : undefined;
            void deliver(current, declarative || payload, ROOM_RING_SECONDS, { kind: 'urgent', receivedAt: Date.now() })
              .catch(error => log('Test call failed', error.message));
          }
        }, CALL_TEST_DELAY_SECONDS * 1000);
        delayedCallTests.set(sub.token, { id: body.id, timer });
      }
      return { ok: true, delaySeconds: CALL_TEST_DELAY_SECONDS };
    }
    const ok = call
      ? await deliver(sub, JSON.stringify({ t: 't', c: 1 }), ROOM_RING_SECONDS, { kind: 'urgent', receivedAt: Date.now() })
      : await deliver(sub, JSON.stringify({ t: 't' }));
    if (!ok) throw new HttpError(502, 'Push service rejected the message');
    return { ok: true };
  },
};

function removeSubscription(token) {
  clearTimeout(delayedCallTests.get(token)?.timer);
  delayedCallTests.delete(token);
  if (subs.delete(token)) {
    saveSubs();
    scheduleRefresh();
  }
}

/* ------------------------------- link previews ------------------------------ */

/**
 * Link previews are fetched here, not by the app, so opening a chat never tells a website the
 * reader's IP address. Only public http(s) hosts are fetched: every connection checks the address
 * it actually connects to (no DNS rebinding), redirects are followed by hand and checked again,
 * and sizes and times are capped.
 */
const PREVIEW_TIMEOUT_MS = 6000;
const MAX_PREVIEW_HTML = 512 * 1024;
const MAX_PREVIEW_IMAGE = 3 * 1024 * 1024;
const PREVIEW_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_PREVIEW_CACHE = 1000;
const MAX_PREVIEW_FETCHES = 16;
const PREVIEW_IMAGE_TYPES = /^image\/(png|jpeg|gif|webp|avif)$/;
const PREVIEW_AGENT = 'Mozilla/5.0 (compatible; nostr.buzz link preview; +https://nostr.buzz)';

/** url -> { at, value } */
const previewCache = new Map();
let previewFetches = 0;

/** DNS lookup that refuses private addresses, used for the connection itself. */
function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true }).then(
    (addresses) => {
      if (!ALLOW_PRIVATE && (addresses.length === 0 || addresses.some(({ address }) => isPrivateAddress(address)))) {
        callback(new Error('Refusing a private address'));
        return;
      }
      if (options?.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    },
    (error) => callback(error),
  );
}

function cleanPreviewUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    if (url.username || url.password) return undefined;
    if (url.port && url.port !== '80' && url.port !== '443') return undefined;
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!ALLOW_PRIVATE) {
      if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) return undefined;
      // IP literals skip the DNS check, so test them here.
      if (net.isIP(host) ? isPrivateAddress(host) : !host.includes('.')) return undefined;
    }
    url.hash = '';
    return url.href;
  } catch {
    return undefined;
  }
}

/** One GET with a byte cap. `truncate` keeps the first `maxBytes` instead of failing (HTML heads). */
function fetchOnce(url, { maxBytes, truncate, accept, signal }) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    const request = client.get(
      target,
      {
        lookup: publicLookup,
        timeout: PREVIEW_TIMEOUT_MS,
        signal,
        headers: { 'User-Agent': PREVIEW_AGENT, Accept: accept, 'Accept-Language': 'en,*;q=0.5' },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          resolve({ status, location: new URL(response.headers.location, target).href });
          return;
        }
        const chunks = [];
        let size = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve({ status, headers: response.headers, body: Buffer.concat(chunks), url });
        };
        response.on('data', (chunk) => {
          if (done) return;
          size += chunk.length;
          if (size > maxBytes) {
            if (!truncate) {
              done = true;
              response.destroy();
              reject(new HttpError(413, 'Too large'));
              return;
            }
            chunks.push(chunk.subarray(0, chunk.length - (size - maxBytes)));
            response.destroy();
            finish();
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', finish);
        response.on('error', (error) => (done ? undefined : reject(error)));
      },
    );
    request.on('timeout', () => request.destroy(new Error('Timed out')));
    request.on('error', reject);
  });
}

async function fetchPublic(value, options) {
  let url = cleanPreviewUrl(value);
  for (let hop = 0; url && hop < 4; hop++) {
    let result;
    try {
      result = await fetchOnce(url, options);
    } catch (error) {
      // Unreachable, too slow, or a host that resolves to a private address.
      if (error instanceof HttpError) throw error;
      throw new HttpError(422, 'Could not load link');
    }
    if (!result.location) return result;
    url = cleanPreviewUrl(result.location);
  }
  throw new HttpError(422, 'Link not allowed');
}

async function withPreviewSlot(task) {
  if (previewFetches >= MAX_PREVIEW_FETCHES) throw new HttpError(503, 'Busy');
  previewFetches++;
  try {
    return await task();
  } finally {
    previewFetches--;
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    const lower = code.toLowerCase();
    if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16) || 32);
    if (lower.startsWith('#')) return String.fromCodePoint(Number(lower.slice(1)) || 32);
    return ENTITIES[lower] ?? whole;
  });
}

function clip(text, max) {
  if (!text) return undefined;
  const clean = decodeEntities(text).replace(/\s+/g, ' ').trim();
  if (!clean) return undefined;
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** Like `clip`, with its line breaks kept. */
function clipLines(text, max) {
  if (!text) return undefined;
  const clean = decodeEntities(text).replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean || undefined;
}

function decodeHtml(body, contentType) {
  const head = body.subarray(0, 2048).toString('latin1');
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType ?? '')?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}

function readMeta(html) {
  const meta = new Map();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attribute = (name) => {
      const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
      return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
    };
    const key = (attribute('property') ?? attribute('name'))?.toLowerCase();
    const content = attribute('content');
    if (key && content && !meta.has(key)) meta.set(key, content);
  }
  return meta;
}

/** What a site answers about a link of its own (oEmbed), for sites whose pages tell servers little. */
async function askSite(url, { ask, ...known }) {
  const address = cleanPreviewUrl(ask);
  if (!address) return undefined;
  const answer = await withPreviewSlot(() => fetchPublic(address, { maxBytes: 256 * 1024, truncate: false, accept: 'application/json' }));
  const found = answer.status >= 200 && answer.status < 300 ? readOembed(answer.body.toString('utf8'), known) : undefined;
  return found && {
    url, title: clip(found.title, 200), description: clip(found.description, 300),
    site: clip(found.site, 80) ?? new URL(url).hostname.replace(/^www\./, ''), image: found.image && cleanPreviewUrl(found.image),
  };
}

/** A post on another network, whole; the card's title and picture are for apps that don't know posts yet. */
async function askPost(url, { ask }) {
  const answer = await withPreviewSlot(() => fetchPublic(ask, { maxBytes: 512 * 1024, truncate: false, accept: 'application/json' }));
  const post = answer.status >= 200 && answer.status < 300 ? readPost(url, answer.body.toString('utf8'), { tidy: clipLines, clean: cleanPreviewUrl }) : undefined;
  return post && { url, title: clip(post.name, 200), description: clip(post.text, 300), site: post.network, image: post.images[0], post };
}

function keepPreview(url, preview) {
  previewCache.set(url, { at: Date.now(), value: preview });
  if (previewCache.size > MAX_PREVIEW_CACHE) previewCache.delete(previewCache.keys().next().value);
  return preview;
}

async function linkPreview(value) {
  const url = cleanPreviewUrl(value);
  if (!url) throw new HttpError(400, 'Bad link');
  const cached = previewCache.get(url);
  if (cached && Date.now() - cached.at < PREVIEW_TTL_MS) return cached.value;

  const elsewhere = postOf(url);
  if (elsewhere) {
    const preview = await askPost(url, elsewhere).catch(() => undefined);
    if (preview) return keepPreview(url, preview);
  }

  const site = oembedOf(url);
  if (site) {
    const preview = await askSite(url, site).catch(() => undefined);
    if (preview?.title) return keepPreview(url, preview);
  }

  const result = await withPreviewSlot(() =>
    fetchPublic(url, { maxBytes: MAX_PREVIEW_HTML, truncate: true, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' }),
  );
  let preview = { url };
  const type = String(result.headers?.['content-type'] ?? '');
  if (result.status >= 200 && result.status < 300 && /text\/html|application\/xhtml\+xml/i.test(type)) {
    const html = decodeHtml(result.body, type);
    const meta = readMeta(html);
    const title = clip(meta.get('og:title') ?? meta.get('twitter:title') ?? /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1], 200);
    const description = clip(meta.get('og:description') ?? meta.get('twitter:description') ?? meta.get('description'), 300);
    const site = clip(meta.get('og:site_name'), 80) ?? new URL(result.url).hostname.replace(/^www\./, '');
    const rawImage = meta.get('og:image:secure_url') ?? meta.get('og:image') ?? meta.get('twitter:image');
    let image;
    if (rawImage) {
      try {
        image = cleanPreviewUrl(new URL(decodeEntities(rawImage), result.url).href);
      } catch {
        image = undefined;
      }
    }
    if (title || description) preview = { url, title, description, site, image };
    // Some pages say more, or their only picture, in the oEmbed answer they point at.
    const more = (!title || !image) && oembedLink(html);
    if (more) {
      const answer = await askSite(url, { ask: new URL(more, result.url).href, site }).catch(() => undefined);
      if (answer?.title) preview = { url, title: title ?? answer.title, description: description ?? answer.description, site, image: image ?? answer.image };
    }
  }

  return keepPreview(url, preview);
}

/**
 * NIP-05 checks for the app. Many sites serve nostr.json without letting a web page read it, so
 * the browser logged an error for each such name and could not verify it. The server asks
 * instead: the page sees one answer, and those sites never see the reader's address.
 */
const NIP05_CHECKS_MAX = 5000;
const nip05Checks = new Map();
async function resolveNip05(identifier) {
  const match = typeof identifier === 'string' ? /^([a-z0-9._-]{1,64})@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/.exec(identifier) : null;
  if (!match || /^[\d.]+$/.test(match[2]) || match[2].endsWith('.local')) return null;
  const [, name, domain] = match;
  if (domain === NIP05_DOMAIN) return nip05Names.get(name)?.pubkey ?? null;
  const cached = nip05Checks.get(identifier);
  if (cached && cached.until > Date.now()) return cached.pubkey;
  let pubkey = null;
  let answered = false;
  try {
    const result = await withPreviewSlot(() => fetchPublic(`https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(name)}`,
      { maxBytes: 1024 * 1024, truncate: false, accept: 'application/json' }));
    answered = true;
    if (result.status >= 200 && result.status < 300) {
      const value = JSON.parse(result.body.toString('utf8'))?.names?.[name];
      if (typeof value === 'string' && HEX64.test(value)) pubkey = value;
    }
  } catch { /* Unreachable, busy, too large or not JSON: not verified for now. */ }
  // A verified name is kept an hour, a site's "no" ten minutes, a failure two.
  nip05Checks.set(identifier, { pubkey, until: Date.now() + (pubkey ? 60 : answered ? 10 : 2) * 60_000 });
  if (nip05Checks.size > NIP05_CHECKS_MAX) nip05Checks.delete(nip05Checks.keys().next().value);
  return pubkey;
}

/** Everyone a site names in its nostr.json (NIP-05), at most 1000, for a feed of their posts. */
const nip05Sites = new Map();
async function peopleAt(domain) {
  if (typeof domain !== 'string' || domain.length > 253 || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain) || /^[\d.]+$/.test(domain) || domain.endsWith('.local')) return null;
  if (domain === NIP05_DOMAIN) return [...new Set([...nip05Names.values()].map(({ pubkey }) => pubkey))].slice(0, 1000);
  const cached = nip05Sites.get(domain);
  if (cached && cached.until > Date.now()) return cached.people;
  let people = [];
  try {
    const result = await withPreviewSlot(() => fetchPublic(`https://${domain}/.well-known/nostr.json`, { maxBytes: 2 * 1024 * 1024, truncate: false, accept: 'application/json' }));
    const names = result.status >= 200 && result.status < 300 ? JSON.parse(result.body.toString('utf8'))?.names : undefined;
    if (names && typeof names === 'object') people = [...new Set(Object.values(names).filter((value) => typeof value === 'string' && HEX64.test(value)))].slice(0, 1000);
  } catch { /* Unreachable, too large or not JSON: nobody known there for now. */ }
  nip05Sites.set(domain, { people, until: Date.now() + (people.length ? 60 : 5) * 60_000 });
  if (nip05Sites.size > 500) nip05Sites.delete(nip05Sites.keys().next().value);
  return people;
}

async function sendPreviewImage(value, response, baseHeaders) {
  const url = cleanPreviewUrl(value);
  if (!url) throw new HttpError(400, 'Bad link');
  const result = await withPreviewSlot(() =>
    fetchPublic(url, { maxBytes: MAX_PREVIEW_IMAGE, truncate: false, accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif' }),
  );
  const type = String(result.headers?.['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (result.status < 200 || result.status >= 300 || !PREVIEW_IMAGE_TYPES.test(type)) throw new HttpError(415, 'Not an image');
  response.writeHead(200, {
    ...baseHeaders,
    'Content-Type': type,
    'Content-Length': result.body.length,
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'cross-origin',
  });
  response.end(result.body);
}

/**
 * A site's small icon (`/favicon/<host>`), found on its front page and passed on, so the site
 * never sees who looks at a link to it.
 */
const ICON_TYPES = /^image\/(?:png|jpeg|gif|webp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon)$/;
const MAX_ICON_BYTES = 200 * 1024;
const MAX_ICONS = 400;
/** host -> { until, type, body }; without a body the site has none. */
const icons = new Map();

async function findIcon(host) {
  const home = `https://${host}/`;
  const page = await withPreviewSlot(() => fetchPublic(home, { maxBytes: MAX_PREVIEW_HTML, truncate: true, accept: 'text/html' })).catch(() => undefined);
  const html = page?.body && /text\/html|application\/xhtml/i.test(String(page.headers?.['content-type'] ?? '')) ? decodeHtml(page.body, page.headers['content-type']) : '';
  for (const url of iconLinks(html, page?.url ?? home)) {
    const icon = await withPreviewSlot(() => fetchPublic(url, { maxBytes: MAX_ICON_BYTES, truncate: false, accept: 'image/*' })).catch(() => undefined);
    const type = String(icon?.headers?.['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (icon?.status === 200 && ICON_TYPES.test(type) && icon.body.length) return { type, body: icon.body };
  }
  return undefined;
}

async function sendIcon(host, response, baseHeaders) {
  if (!/^[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+$/.test(host) || !cleanPreviewUrl(`https://${host}/`)) throw new HttpError(400, 'Bad host');
  let icon = icons.get(host);
  if (!icon || icon.until < Date.now()) {
    if (previewFetches >= MAX_PREVIEW_FETCHES) throw new HttpError(503, 'Busy');
    const found = await findIcon(host);
    icon = { ...found, until: Date.now() + (found ? 7 * DAY_MS : 60 * 60_000) };
    icons.delete(host);
    icons.set(host, icon);
    if (icons.size > MAX_ICONS) icons.delete(icons.keys().next().value);
  }
  if (!icon.body) throw new HttpError(404, 'No icon');
  response.writeHead(200, {
    ...baseHeaders, 'Content-Type': icon.type, 'Content-Length': icon.body.length, 'Cache-Control': 'public, max-age=604800',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'Cross-Origin-Resource-Policy': 'cross-origin',
  });
  response.end(icon.body);
}

/** Where pictures are made small (deploy/server/README.md, "Pictures"), asked from inside. */
const PICTURES_URL = process.env.PICTURES_URL ?? 'https://push.nostr.buzz/img';
const MAX_DRAWN = 100;
const MAX_DRAWING = 4;
/** path -> { until, png } */
const drawnCards = new Map();
let drawing = 0;

/** A picture as a data: address for the card, or undefined: the card is drawn without it. */
async function cardPicture(url) {
  if (!url) return undefined;
  try {
    const answer = await fetch(`${PICTURES_URL}/unsafe/avatar/${Buffer.from(url).toString('base64url')}.png`, { signal: AbortSignal.timeout(3000) });
    if (!answer.ok || answer.headers.get('content-type') !== 'image/png') return undefined;
    return `data:image/png;base64,${Buffer.from(await answer.arrayBuffer()).toString('base64')}`;
  } catch {
    return undefined;
  }
}

/** The picture of a shared link (`/card/<code>.png`). */
async function sendCardImage(path, response, baseHeaders) {
  let card = drawnCards.get(path);
  if (!card || card.until < Date.now()) {
    const art = await shareCards.art(path);
    if (!art) throw new HttpError(404, 'Not found');
    if (drawing >= MAX_DRAWING) throw new HttpError(503, 'Busy');
    drawing++;
    try {
      const [avatar, logo] = await Promise.all([cardPicture(art.avatar), cardPicture('https://nostr.buzz/icons/icon-512.png')]);
      card = { until: Date.now() + 60 * 60_000, png: await drawCard({ ...art, avatar, logo }) };
    } finally {
      drawing--;
    }
    drawnCards.delete(path);
    drawnCards.set(path, card);
    if (drawnCards.size > MAX_DRAWN) drawnCards.delete(drawnCards.keys().next().value);
  }
  response.writeHead(200, { ...baseHeaders, 'Content-Type': 'image/png', 'Content-Length': card.png.length, 'Cache-Control': 'public, max-age=3600', 'Cross-Origin-Resource-Policy': 'cross-origin' });
  response.end(card.png);
}

/** Forgets what was kept about a link, so it is read again. Only from inside this container. */
function forgetPreview(request, value) {
  const inside = /^(?:127\.|::1$|::ffff:127\.)/.test(request.socket.remoteAddress ?? '') && !request.headers['x-real-ip'] && !request.headers['x-forwarded-for'];
  if (!inside) throw new HttpError(404, 'Not found');
  const url = cleanPreviewUrl(value);
  if (!url) throw new HttpError(400, 'Bad link');
  icons.delete(new URL(url).hostname);
  return { forgotten: previewCache.delete(url) };
}

/* ---------------------------------- NIP-05 ---------------------------------- */

/**
 * Free NIP-05 names (name@NIP05_DOMAIN). Anyone can ask who a name belongs to; only the key
 * owner can claim or release a name, proved with a NIP-98 signed request. One name per key:
 * claiming a new one releases the old one.
 *
 * For identifiers on the site's own domain, https://NIP05_DOMAIN/.well-known/nostr.json must be
 * answered by this server (NIP-05 does not allow redirects).
 */
const NIP05_DOMAIN = (process.env.NIP05_DOMAIN ?? 'nostr.buzz').toLowerCase();
const NIP05_FILE = path.join(DATA_DIR, 'nip05.json');
const NIP05_NAME = /^[a-z0-9][a-z0-9._-]{1,29}$/;
const NIP05_RESERVED = new Set([
  '_', 'abuse', 'admin', 'administrator', 'api', 'app', 'billing', 'buzz', 'contact', 'help', 'info', 'mail', 'me',
  'mod', 'moderator', 'news', 'nostr', 'nostrbuzz', 'null', 'official', 'owner', 'postmaster', 'push', 'root',
  'security', 'staff', 'support', 'system', 'team', 'undefined', 'webmaster', 'www',
  // Pages and folders of the site: nostr.buzz/<name> opens a person (the same list as src/lib/profilePath.ts).
  'about', 'account', 'app', 'apps', 'article', 'assets', 'badges', 'blog', 'books', 'buzz-connect', 'calls', 'chat', 'chats', 'download', 'emojis', 'events', 'explore', 'feed',
  'games', 'groups', 'help', 'hive', 'home', 'icons', 'index', 'invite', 'join', 'library', 'live', 'livekit', 'login', 'logout', 'media', 'meeting', 'messages', 'models', 'more', 'music',
  'notifications', 'open', 'pay', 'people', 'privacy', 'profile', 'reads', 'remoteloginsuccess', 'rooms', 'search', 'settings', 'share', 'share-card', 'signup', 'social', 'sounds', 'status', 'terms', 'themes', 'wallet',
]);

/** name -> { pubkey, createdAt } */
const nip05Names = new Map(Object.entries(readJson(NIP05_FILE)?.names ?? {}));
/** pubkey -> name */
const nip05ByPubkey = new Map([...nip05Names].map(([name, entry]) => [entry.pubkey, name]));
const lightningAliases = new Map([...nip05Names.values()]
  .filter(entry => entry.spark && entry.lightningName).map(entry => [entry.lightningName, entry.pubkey]));

function lightningEntry(name) {
  const identity = nip05ByPubkey.get(lightningAliases.get(name)) ?? name;
  const entry = nip05Names.get(identity);
  return entry?.spark && (entry.lightningName ?? identity) === name ? entry : undefined;
}

let nip05Timer;
function saveNip05() {
  nip05Timer ??= setTimeout(() => {
    nip05Timer = undefined;
    try {
      writeJsonAtomic(NIP05_FILE, { names: Object.fromEntries(nip05Names) }, 0o600);
    } catch (error) {
      log('Could not save NIP-05 names', error);
    }
  }, 500);
}

function cleanNip05Name(value) {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!NIP05_NAME.test(name) || /[._-]{2}/.test(name) || /[._-]$/.test(name)) return undefined;
  return name;
}

function nip05Status(name) {
  if (!name) return { available: false, reason: 'Use 2 to 30 letters, numbers, dots, dashes or underscores.' };
  if (NIP05_RESERVED.has(name)) return { available: false, reason: 'This name is reserved.' };
  if (nip05Names.has(name)) return { available: false, reason: 'This name is taken.', pubkey: nip05Names.get(name).pubkey };
  if (lightningAliases.has(name)) return { available: false, reason: 'This name is taken.' };
  return { available: true };
}

function readRaw(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'Body too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', () => reject(new HttpError(400, 'Bad request')));
  });
}

/** Check a NIP-98 Authorization header for this exact request. Returns the signer's pubkey. */
function verifyHttpAuth(request, pathname, method, raw, exactUrl) {
  const header = String(request.headers.authorization ?? '');
  if (!header.startsWith('Nostr ')) throw new HttpError(401, 'Sign the request (NIP-98).');
  let event;
  try {
    event = JSON.parse(Buffer.from(header.slice(6), 'base64').toString('utf8'));
    if (event.kind !== 27235 || !verifyEvent(event)) throw new Error();
  } catch {
    throw new HttpError(401, 'Bad authorization.');
  }
  if (!Number.isSafeInteger(event.created_at) || Math.abs(Date.now() / 1000 - event.created_at) > 60) throw new HttpError(401, 'Signed too long ago. Check your clock.');
  const tag = name => {
    const matches = event.tags.filter(item => item[0] === name);
    return matches.length === 1 ? matches[0][1] : undefined;
  };
  if (exactUrl) {
    if (request.url !== pathname || tag('u') !== exactUrl || tag('method') !== method) throw new HttpError(401, 'Signed for another request.');
  } else {
    let url;
    try {
      url = new URL(tag('u'));
    } catch {
      throw new HttpError(401, 'Bad authorization URL.');
    }
    const host = String(request.headers['x-forwarded-host'] ?? request.headers.host ?? '').toLowerCase();
    if (url.pathname !== pathname || url.host.toLowerCase() !== host) throw new HttpError(401, 'Signed for another address.');
    if (String(tag('method')).toUpperCase() !== method) throw new HttpError(401, 'Signed for another method.');
  }
  if ((exactUrl || raw.length > 0) && tag('payload') !== crypto.createHash('sha256').update(raw).digest('hex')) {
    throw new HttpError(401, 'Signed for another body.');
  }
  return event.pubkey;
}

/* ------------------------- Lightning addresses (LUD-16) ------------------------ */

/**
 * name@NIP05_DOMAIN is also a Lightning address once its owner links their built-in wallet
 * (Spark). Invoices are created straight for that wallet (Spark's receiverIdentityPubkey), so
 * the sats never pass through this server; its own Spark wallet only asks for the invoices and
 * holds nothing. Zaps (NIP-57) get a receipt signed by this server's zap key once paid.
 *
 * nostr.buzz/.well-known/lnurlp/<name> is proxied here (deploy/server/Caddyfile). Each
 * descriptor points to this server for invoice creation.
 */
const LIGHTNING_FILE = path.join(DATA_DIR, 'lightning.json');
const SPARK_ID = /^0[23][0-9a-f]{64}$/;
const LN_MIN_MSATS = 1_000;
const LN_MAX_MSATS = 10_000_000_000;

/** This server's own keys: a Spark wallet (asks for invoices) and the key that signs zap receipts. */
function lightningKeys() {
  let keys = readJson(LIGHTNING_FILE);
  if (!keys?.mnemonic || !HEX64.test(keys?.zapKey ?? '')) {
    keys = { mnemonic: generateSeedWords(), zapKey: Buffer.from(generateSecretKey()).toString('hex') };
    writeJsonAtomic(LIGHTNING_FILE, keys, 0o600);
  }
  return keys;
}
const zapKey = Uint8Array.from(Buffer.from(lightningKeys().zapKey, 'hex'));
const zapPubkey = getPublicKey(zapKey);
const received = openReceivedMessages(path.join(DATA_DIR, 'received.sqlite'), zapKey);
const isSupportWallet = (name, entry) =>
  name === 'nostr.buzz' && NIP05_DOMAIN === 'nostr.buzz' && entry?.pubkey === SUPPORTER_OWNER;
const supporterWalletActive = () => isSupportWallet('nostr.buzz', lightningEntry('nostr.buzz'));
const boardSnapshot = supporters => ({ address: 'nostr.buzz@nostr.buzz', recipient: SUPPORTER_OWNER, active: supporterWalletActive(), supporters });
const boardViewers = new Set();
const legacyBoardViewers = new Set();
const pendingBoardUpdates = new WeakMap();
function sendBoardChunk(viewer, chunk) {
  if (viewer.destroyed) return;
  if (!viewer.writableNeedDrain) {
    viewer.write(chunk);
    return;
  }
  // A board with long comments can exceed the socket's write buffer. Keep only
  // the newest pending snapshot for this viewer until the previous one drains.
  if (chunk.startsWith(':')) return;
  if (!pendingBoardUpdates.has(viewer)) {
    viewer.once('drain', () => {
      const latest = pendingBoardUpdates.get(viewer);
      pendingBoardUpdates.delete(viewer);
      if (latest) sendBoardChunk(viewer, latest);
    });
  }
  pendingBoardUpdates.set(viewer, chunk);
}
function broadcastBoard(viewers, rows) {
  const update = 'data: ' + JSON.stringify(boardSnapshot(rows)) + '\n\n';
  for (const viewer of viewers) sendBoardChunk(viewer, update);
}
received.supporters.subscribe(rows => {
  if (boardViewers.size) broadcastBoard(boardViewers, rows);
  if (legacyBoardViewers.size) broadcastBoard(legacyBoardViewers, received.supporters.top({ namedOnly: true }));
});
setInterval(() => {
  for (const viewers of [boardViewers, legacyBoardViewers]) {
    for (const viewer of viewers) sendBoardChunk(viewer, ': heartbeat\n\n');
  }
}, 25_000).unref();
let importingSupporters = false;
async function importSupporters() {
  if (!supporterWalletActive() || importingSupporters) return;
  importingSupporters = true;
  try { await syncSupporterHistory(ZAP_RELAYS, zapPubkey, received.supporters.record); }
  catch { log('Could not sync public supporter receipts.'); }
  finally { importingSupporters = false; }
}
setTimeout(importSupporters, 1000).unref();
setInterval(importSupporters, 24 * 60 * 60_000).unref();

/** Badges go to the same relays as zap receipts, so apps and profiles can find them. */
const BADGE_RELAYS = [...new Set([...ZAP_RELAYS, 'wss://relay.nostr.buzz/'])];
function publishBadgeEvent(event) {
  return publishZap(event, BADGE_RELAYS, Date.now() + 20_000, () => {})?.catch(() => log('Could not publish a supporter badge event.'));
}
/** Gives the badge the moment support reaches it: before, it was only signed when the supporter's own app asked. */
function awardSupporters() {
  if (!supporterWalletActive()) return;
  try { for (const award of received.badges.due()) publishBadgeEvent(award); }
  catch { log('Could not award supporter badges.'); }
}
received.supporters.subscribe(awardSupporters);
// The issuer's profile and the definition are fixed events: sending them on every start costs relays nothing.
setTimeout(() => {
  if (!supporterWalletActive()) return;
  publishBadgeEvent(received.badges.profile());
  publishBadgeEvent(received.badges.definition());
}, 3000).unref();
// An award was sent to relays once, and a relay that was down then never got it. Each start sends
// them all again, one at a time (the same events, so relays that have them keep one copy), then
// awards anyone the history import found.
setTimeout(async () => {
  if (!supporterWalletActive()) return;
  for (const award of received.badges.awards()) await publishBadgeEvent(award);
  awardSupporters();
}, 60_000).unref();

const dmReads = openDmReads(path.join(DATA_DIR, 'received.sqlite'), vapid.privateKey);
const socialPush = openSocialPush(path.join(DATA_DIR, 'received.sqlite'), subs, deliver, log, dmReads.hasRead);
// Keep the original read MAC for existing clients. Each access mode has its own signed challenge.
const sessionKey = crypto.randomBytes(32);
const sessionMac = (scope, challenge, access) => crypto.createHmac('sha256', sessionKey)
  .update((access === 'outgoing' ? 'outgoing/' : '') + scope + '.' + challenge).digest('hex');
const sessionLifetime = 8 * 60 * 60_000;

function readMessageSession(request, access) {
  const match = /^Bearer (([a-f0-9]{64})\.(0[23][a-f0-9]{64})\.(\d{13}))\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(request.headers.authorization ?? '');
  const unauthorized = () => new HttpError(401, 'Authorize this wallet history session.');
  if (!match) throw unauthorized();
  const [, scope, owner, spark, expiresAt, mac, secret] = match;
  const challenge = crypto.createHash('sha256').update(secret).digest('hex');
  const expected = sessionMac(scope, challenge, access);
  if (Number(expiresAt) <= Date.now() || !crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(mac, 'hex'))) throw unauthorized();
  return { owner, spark };
}

function parseMessageBody(raw) {
  try {
    const body = JSON.parse(raw.toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* Malformed JSON. */ }
  throw new HttpError(400, 'Invalid message request.');
}

function messageRefs(refs) {
  if (!Array.isArray(refs) || refs.length > MAX_REFS || !refs.every(ref => typeof ref === 'string' && HEX64.test(ref))) {
    throw new HttpError(400, 'Invalid message references.');
  }
  return [...new Set(refs)];
}

function saveOutgoing(owner, spark, body, admission) {
  const { paymentHash, transferId, message } = body;
  if (Object.keys(body).some(key => !['paymentHash', 'transferId', 'message'].includes(key)) ||
      typeof paymentHash !== 'string' || !HEX64.test(paymentHash) ||
      (transferId !== undefined && (typeof transferId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(transferId))) ||
      typeof message !== 'string' || !message.trim() || !message.isWellFormed() || Buffer.byteLength(message, 'utf8') > 4096) {
    throw new HttpError(400, 'Expected an exact payment hash, optional Spark transfer UUID and up to 4096 bytes of message text.');
  }
  const result = received.saveOutgoing(owner, spark, { paymentHash, transferId, message }, admission);
  if (result === 'conflict') throw new HttpError(409, 'An earlier shared message or transfer association was kept.');
  if (result === 'limited') throw new HttpError(429, 'Daily limit for new shared messages reached.', 'DAILY_NOTE_LIMIT');
  return { ok: true };
}

let sparkWorker;
/** Isolate Spark's deadline-sensitive gRPC authentication from relay reconnects and DNS lookups. */
function callSpark(method, params) {
  if (!sparkWorker) {
    const child = fork(new URL('./spark-invoices.js', import.meta.url), [LIGHTNING_FILE], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const pending = new Map();
    sparkWorker = { child, pending };
    child.on('message', ({ id, result, error }) => {
      const call = pending.get(id);
      if (!call) return;
      if (error) call.reject(new Error(error));
      else call.resolve(result);
    });
    const stopped = () => {
      if (sparkWorker?.child === child) sparkWorker = undefined;
      for (const call of pending.values()) call.reject(new Error('Spark invoice service disconnected.'));
    };
    child.on('error', stopped);
    child.once('disconnect', stopped);
  }
  const { child, pending } = sparkWorker;
  // Invoice requests wait up to a minute each: never let them pile up ahead of the paid checks.
  if (method !== 'status' && pending.size >= 48) return Promise.reject(new Error('Spark invoice service busy.'));
  const id = crypto.randomUUID();
  const { promise, resolve, reject } = Promise.withResolvers();
  pending.set(id, { resolve, reject });
  const timer = setTimeout(() => reject(new Error('Spark invoice service timed out.')), 60_000);
  child.send({ id, method, params }, (error) => {
    if (error) reject(error);
  });
  return promise.finally(() => {
    clearTimeout(timer);
    pending.delete(id);
  });
}

function lnMetadata(name, publicComments) {
  const description = `Pay ${name} on ${NIP05_DOMAIN}`;
  return JSON.stringify([
    ['text/plain', publicComments ? description + '. Comments submitted with ordinary payments are public on the supporter leaderboard.' : description],
    ['text/identifier', `${name}@${NIP05_DOMAIN}`],
  ]);
}

/** Where wallets ask for invoices: this server, as the outside world reaches it. */
function publicBase(request) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const host = String(request.headers['x-forwarded-host'] ?? request.headers.host ?? '').split(',')[0].trim();
  return `https://${host}`;
}

function lnDescriptor(name, base) {
  const publicComments = isSupportWallet(name, lightningEntry(name));
  return {
    tag: 'payRequest',
    callback: `${base}/lnurlp/${name}${publicComments ? '~public' : ''}/callback`,
    minSendable: LN_MIN_MSATS,
    maxSendable: LN_MAX_MSATS,
    metadata: lnMetadata(name, publicComments),
    commentAllowed: COMMENT_LIMIT,
    allowsNostr: true,
    nostrPubkey: zapPubkey,
  };
}

function mayShareSupportComment(request, searchParams) {
  const choice = searchParams.getAll('share_comment');
  if (choice.length) return choice.length === 1 && choice[0] === '1';
  // Cached first-party clients describe comments as private. Native wallets rely on the LNURL disclosure.
  const source = request.headers.origin ?? request.headers.referer;
  if (!source) return true;
  try {
    const host = new URL(source).hostname.toLowerCase().replace(/\.$/, '');
    return Boolean(host) && host !== 'nostr.buzz' && !host.endsWith('.nostr.buzz');
  } catch { return false; }
}

/** Everything the site publishes: NIP-05 names and Lightning address descriptors. */
function namesSnapshot(base) {
  const names = {};
  const lnurlp = {};
  for (const [name, entry] of [...nip05Names].sort(([a], [b]) => a.localeCompare(b))) {
    names[name] = entry.pubkey;
    if (entry.spark) {
      const walletName = entry.lightningName ?? name;
      lnurlp[walletName] = lnDescriptor(walletName, base);
    }
  }
  return { names, lnurlp };
}

/** A NIP-57 zap request for this recipient and amount, or an error message. */
function checkZapRequest(text, recipient, msats) {
  let event;
  try {
    event = JSON.parse(text);
  } catch {
    return 'The zap request is not valid JSON.';
  }
  if (!event || event.kind !== 9734 || !verifyEvent(event)) return 'The zap request is not signed.';
  const tags = (name) => event.tags.filter((tag) => tag[0] === name);
  if (tags('p').length !== 1 || tags('p')[0][1] !== recipient) return 'The zap request is for someone else.';
  const amount = tags('amount')[0]?.[1];
  if (amount !== undefined && Number(amount) !== msats) return 'The zap request amount does not match.';
  if (tags('e').length > 1) return 'The zap request has more than one event.';
  return event;
}


function makeZapDelivery(recipient, job, preimage, settledAt) {
  const request = JSON.parse(job.zapText);
  const tags = [['p', recipient], ['P', request.pubkey], ['bolt11', job.invoice], ['description', job.zapText]];
  for (const name of ['e', 'a', 'k']) {
    const value = request.tags.find(tag => tag[0] === name)?.[1];
    if (value) tags.push([name, value]);
  }
  if (preimage) tags.push(['preimage', preimage]);
  const receipt = finalizeEvent({ kind: 9735, created_at: Math.floor(settledAt / 1000), content: '', tags }, zapKey);
  const wanted = (request.tags.find(tag => tag[0] === 'relays') ?? []).slice(1)
    .filter(url => url.startsWith('wss://') && cleanRelay(url)).map(url => new URL(url).href);
  return { receipt, relays: [...new Set([...ZAP_RELAYS, ...wanted.slice(0, 8)])] };
}

/**
 * A zap request names relays for its receipt, and whoever writes it chooses them: never let that
 * reach this server's own network. A relay left out is never acknowledged and stays outstanding.
 */
async function publishToPublicRelays(receipt, relays, expiresAt, acknowledge) {
  const open = await Promise.all(relays.map(async url => {
    try { return await isPublicHost(new URL(url).hostname) ? url : undefined; } catch { return undefined; }
  }));
  return publishZap(receipt, open.filter(Boolean), expiresAt, acknowledge);
}

function pollEveryThreeSeconds(task, failure) {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try { await task(); }
    catch { log(failure); }
    finally { running = false; }
  }, 3000).unref();
}
pollEveryThreeSeconds(
  () => received.poll(({ id, hash, fallback }, spark) => callSpark('status', { id, hash, fallback, spark }), makeZapDelivery),
  'Could not check received payments.',
);
// Give fresh receipts their own slots even when a previous payment is retrying a slow relay.
for (const retry of [false, true]) {
  pollEveryThreeSeconds(
    () => received.deliver(publishToPublicRelays, () => log('Zap receipt reached its delivery deadline. Outstanding relays retained in the outbox.'), retry),
    'Could not check zap delivery.',
  );
}

/** Who is asking, as the rate limits see them. */
function clientAddress(request) {
  const forwarded = process.env.TRUST_PROXY === '1' ? String(request.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
  return forwarded || request.socket.remoteAddress || '';
}

/**
 * Invoices cost the asker nothing, so one network must not be able to use up what everyone
 * shares: the callback credits below, and a wallet's 64 open invoices. Each network gets 20
 * invoices a minute, and 30 in ten minutes for any one address (an invoice lives ten minutes).
 */
const invoiceBudget = openBudget();
setInterval(() => invoiceBudget.sweep(), 60_000).unref();

// Shared across IPs and wallets. Bound unauthenticated signature checks and calls to Spark even behind a proxy.
let callbackCredits = 32;
let refillAt = Date.now();
function acceptCallback() {
  const now = Date.now();
  callbackCredits = Math.min(32, callbackCredits + Math.max(0, now - refillAt) / 250);
  refillAt = now;
  if (callbackCredits < 1) return false;
  callbackCredits--;
  return true;
}

async function handleLightning(request, response, pathname, searchParams, headers, send) {
  const open = () => {
    headers['Access-Control-Allow-Origin'] = '*';
  };
  if (request.method === 'POST' && pathname === '/lnaddr/messages/session') {
    const raw = await readRaw(request);
    const body = parseMessageBody(raw);
    if (body.access !== undefined && body.access !== 'outgoing') throw new HttpError(400, 'Invalid message session access.');
    const owner = verifyHttpAuth(request, pathname, 'POST', raw, body.access && publicBase(request) + pathname);
    if (body?.owner !== owner || typeof body.spark !== 'string' || !SPARK_ID.test(body.spark) ||
        typeof body.challenge !== 'string' || !HEX64.test(body.challenge)) throw new HttpError(403, 'Wrong wallet scope.');
    const expiresAt = Date.now() + sessionLifetime;
    const scope = [owner, body.spark, expiresAt].join('.');
    send(200, { token: scope + '.' + sessionMac(scope, body.challenge, body.access), expiresAt });
    return true;
  }
  if (request.method === 'POST' && pathname === '/lnaddr/messages') {
    const { owner, spark } = readMessageSession(request, 'read');
    const { refs } = await readBody(request);
    send(200, { messages: received.lookup(owner, spark, messageRefs(refs)) });
    return true;
  }
  if (request.method === 'POST' && pathname === '/lnaddr/messages/outgoing') {
    const { owner, spark } = readMessageSession(request, 'outgoing');
    const body = await readBody(request);
    const linked = nip05Names.get(nip05ByPubkey.get(owner));
    const registered = linked?.pubkey === owner && linked.spark === spark;
    send(200, saveOutgoing(owner, spark, body, registered ? 'registered' : 'unregistered'));
    return true;
  }
  if (request.method === 'POST' && (pathname === '/lnaddr/messages/host' || pathname === '/lnaddr/messages/host/outgoing')) {
    if (!historyReaderPubkey) throw new HttpError(404, 'Hosted history is disabled.');
    const raw = await readRaw(request);
    const signer = verifyHttpAuth(request, pathname, 'POST', raw, historyHostBase + pathname);
    if (signer !== historyReaderPubkey) throw new HttpError(403, 'Unauthorized wallet host.');
    const { owner, spark, ...body } = parseMessageBody(raw);
    if (typeof owner !== 'string' || !HEX64.test(owner) || typeof spark !== 'string' || !SPARK_ID.test(spark)) {
      throw new HttpError(400, 'Invalid hosted wallet scope.');
    }
    if (pathname === '/lnaddr/messages/host/outgoing') {
      send(200, saveOutgoing(owner, spark, body, 'host'));
    } else {
      if (Object.keys(body).length !== 1) throw new HttpError(400, 'Expected message references.');
      send(200, { messages: received.lookup(owner, spark, messageRefs(body.refs), true) });
    }
    return true;
  }
  if (request.method === 'GET' && pathname === '/social/supporters/live') {
    open();
    if (boardViewers.size + legacyBoardViewers.size >= 1024) {
      send(503, { error: 'Live supporter updates are busy.' });
      return true;
    }
    response.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    const v2 = searchParams.get('v') === '2';
    const viewers = v2 ? boardViewers : legacyBoardViewers;
    viewers.add(response);
    response.once('close', () => viewers.delete(response));
    const rows = v2 ? received.supporters.top() : received.supporters.top({ namedOnly: true });
    sendBoardChunk(response, 'retry: 10000\ndata: ' + JSON.stringify(boardSnapshot(rows)) + '\n\n');
    return true;
  }
  if (request.method === 'GET' && pathname === '/social/supporters/badge') {
    open();
    const pubkey = String(searchParams.get('pubkey') ?? '');
    if (!HEX64.test(pubkey)) throw new HttpError(400, 'Invalid pubkey.');
    const { sats, award, fresh } = received.badges.lookup(pubkey);
    if (fresh) publishBadgeEvent(award);
    send(200, { issuer: received.badges.issuer, badge: received.badges.coordinate, sats, ...(award && { award }) });
    return true;
  }
  if (request.method === 'GET' && pathname === '/social/supporters') {
    open();
    const rows = searchParams.get('v') === '2' ? received.supporters.top() : received.supporters.top({ namedOnly: true });
    send(200, boardSnapshot(rows));
    return true;
  }
  if (request.method === 'GET' && pathname === '/names/snapshot') {
    open();
    send(200, namesSnapshot(publicBase(request)));
    return true;
  }
  if (request.method === 'GET' && pathname === '/lnaddr/lookup') {
    const pubkey = String(searchParams.get('pubkey') ?? '');
    const name = HEX64.test(pubkey) ? nip05ByPubkey.get(pubkey) : undefined;
    const entry = nip05Names.get(name);
    const walletName = entry?.lightningName ?? name;
    send(200, { domain: NIP05_DOMAIN, name: walletName ?? null, address: entry?.spark ? `${walletName}@${NIP05_DOMAIN}` : null });
    return true;
  }
  // A wallet restored under another Nostr account keeps being paid by the address its first
  // account linked. Only the wallet's holder may ask which addresses those are: the request
  // carries the wallet's own signature, the same proof that links an address.
  if (request.method === 'POST' && pathname === '/lnaddr/wallet') {
    let body;
    try { body = JSON.parse((await readRaw(request)).toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON'); }
    const pubkey = String(body?.pubkey ?? '');
    const spark = String(body?.spark ?? '').toLowerCase();
    if (!HEX64.test(pubkey) || !SPARK_ID.test(spark)) throw new HttpError(400, 'This is not a Spark wallet key.');
    if (!provesSparkKey(NIP05_DOMAIN, pubkey, spark, body.proof)) throw new HttpError(403, 'This wallet did not sign the request.');
    const addresses = [...nip05Names].filter(([, entry]) => entry.spark === spark)
      .map(([name, entry]) => `${entry.lightningName ?? name}@${NIP05_DOMAIN}`).sort();
    send(200, { addresses });
    return true;
  }
  if (request.method === 'POST' && ['/lnaddr/register', '/lnaddr/remove', '/lnaddr/rename'].includes(pathname)) {
    const raw = await readRaw(request);
    const pubkey = verifyHttpAuth(request, pathname, 'POST', raw);
    const name = nip05ByPubkey.get(pubkey);
    const entry = name ? nip05Names.get(name) : undefined;
    if (pathname === '/lnaddr/remove') {
      if (entry?.spark) {
        lightningAliases.delete(entry.lightningName);
        delete entry.lightningName;
        delete entry.spark;
        saveNip05();
      }
      send(200, { ok: true });
      return true;
    }
    if (!name || !entry) throw new HttpError(409, `Get a name@${NIP05_DOMAIN} first.`);
    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new HttpError(400, 'Invalid JSON');
    }
    const spark = String(body?.spark ?? '').toLowerCase();
    if (!SPARK_ID.test(spark)) throw new HttpError(400, 'This is not a Spark wallet key.');
    if (pathname === '/lnaddr/rename') {
      if (spark !== entry.spark) throw new HttpError(409, 'This wallet is not linked to the address.');
      const next = cleanNip05Name(body.name);
      if (!next) throw new HttpError(400, 'Invalid address name.');
      const current = entry.lightningName ?? name;
      if (next !== current) {
        if (body.previous !== current) throw new HttpError(409, 'Your address has changed. Reopen your wallet and try again.');
        if (next !== name) {
          const status = nip05Status(next);
          if (!status.available) throw new HttpError(409, status.reason);
        }
        const updated = { ...entry, lightningName: next };
        // Persist before acknowledging or switching live callbacks. Old-format entries use the identity name.
        writeJsonAtomic(NIP05_FILE, { names: { ...Object.fromEntries(nip05Names), [name]: updated } }, 0o600);
        nip05Names.set(name, updated);
        lightningAliases.delete(entry.lightningName);
        lightningAliases.set(next, pubkey);
      }
      send(200, { address: `${next}@${NIP05_DOMAIN}` });
      return true;
    }
    if (entry.spark !== spark) {
      // Only the wallet's owner may point an address at it. Apps from before this check send no proof.
      if (!provesSparkKey(NIP05_DOMAIN, pubkey, spark, body.proof)) {
        throw new HttpError(body.proof === undefined ? 426 : 403, body.proof === undefined ? 'Update the app to link this wallet.' : 'This wallet did not sign the request.');
      }
      entry.spark = spark;
      saveNip05();
      log('Lightning address', name);
    }
    const walletName = entry.lightningName ?? name;
    send(200, { name: walletName, address: `${walletName}@${NIP05_DOMAIN}` });
    return true;
  }
  const described = /^\/\.well-known\/lnurlp\/([^/]+)$/.exec(pathname);
  if (request.method === 'GET' && described) {
    open();
    const name = cleanNip05Name(decodeURIComponent(described[1]));
    if (!name || !lightningEntry(name)) {
      send(404, { status: 'ERROR', reason: 'No such Lightning address.' });
      return true;
    }
    send(200, lnDescriptor(name, publicBase(request)));
    return true;
  }
  const callback = /^\/lnurlp\/([^/~]+)(~public)?\/callback$/.exec(pathname);
  if (request.method === 'GET' && callback) {
    open();
    const name = cleanNip05Name(decodeURIComponent(callback[1]));
    const entry = lightningEntry(name);
    if (!entry) {
      send(404, { status: 'ERROR', reason: 'No such Lightning address.' });
      return true;
    }
    const msats = Number(searchParams.get('amount'));
    if (searchParams.getAll('amount').length !== 1 || !Number.isSafeInteger(msats) || msats < LN_MIN_MSATS || msats > LN_MAX_MSATS) {
      send(400, { status: 'ERROR', reason: 'Amount out of range.' });
      return true;
    }
    if (msats % 1000 !== 0) {
      send(400, { status: 'ERROR', reason: 'Send whole sats.' });
      return true;
    }
    const network = networkOf(clientAddress(request));
    if (!invoiceBudget.take('network/' + network, 20, 60_000) || !invoiceBudget.take(`address/${network}/${name}`, 30, 10 * 60_000)) {
      send(429, { status: 'ERROR', reason: 'Too many invoice requests. Try again later.' });
      return true;
    }
    const zapText = searchParams.get('nostr');
    const comment = searchParams.get('comment') ?? '';
    const supportWallet = isSupportWallet(name, entry);
    // Keep cached descriptors bound to the metadata and comment visibility they advertised.
    const publicPath = callback[2] === '~public';
    const legacyFlags = searchParams.getAll('public_comments');
    const publicComments = publicPath || legacyFlags[0] === '1';
    if ((publicComments && !supportWallet) || legacyFlags.length > 1 || (publicPath && legacyFlags.length)) {
      send(400, { status: 'ERROR', reason: 'Refresh the Lightning address before paying.' });
      return true;
    }
    const ordinarySupport = supportWallet && zapText === null;
    const tracked = Boolean(ordinarySupport || comment || zapText !== null);
    if ([...comment].length > COMMENT_LIMIT || searchParams.getAll('comment').length > 1 ||
        searchParams.getAll('nostr').length > 1 || (zapText !== null && (!zapText || Buffer.byteLength(zapText) > 8192))) {
      send(400, { status: 'ERROR', reason: 'Invalid comment or zap request length.' });
      return true;
    }
    let zap;
    if (zapText) {
      zap = checkZapRequest(zapText, entry.pubkey, msats);
      if (typeof zap === 'string') {
        send(400, { status: 'ERROR', reason: zap });
        return true;
      }
    }
    // Every invoice is a call to Spark, tracked or not. A request that was refused above costs no credit.
    if (!acceptCallback()) {
      send(429, { status: 'ERROR', reason: 'Too many invoice requests. Try again later.' });
      return true;
    }
    // Snapshot the address before awaiting the issuer. A simultaneous relink must never move this note.
    const { pubkey: owner, spark } = entry;
    const message = [...new Set([zap?.content, comment].filter(Boolean))].join('\n');
    const release = tracked ? received.reserve(spark) : undefined;
    if (tracked && !release) {
      send(429, { status: 'ERROR', reason: 'Invoice service busy. Try again later.' });
      return true;
    }
    const descriptionHash = crypto.createHash('sha256').update(zapText ?? lnMetadata(name, publicComments)).digest('hex');
    const sats = msats / 1000;
    try {
      const created = await callSpark(tracked ? 'trackedInvoice' : 'invoice', {
        amountSats: sats,
        descriptionHash,
        receiverIdentityPubkey: spark,
        expirySeconds: 600,
      });
      // Spark verifies the embedded direct-payment amount. Check the Lightning amount before returning the invoice too.
      if (ordinarySupport && Number(decodeBolt11(created.invoice).sections.find(field => field.name === 'amount')?.value) !== msats) {
        throw new Error('Unexpected support invoice amount.');
      }
      if (tracked) {
        const support = ordinarySupport ? {
          sats,
          message: publicComments && mayShareSupportComment(request, searchParams) ? comment : '',
        } : undefined;
        received.add(owner, spark, created, message, zapText, support);
      }
      send(200, { pr: created.invoice, routes: [] });
    } catch {
      log('Lightning address invoice creation failed.');
      send(502, { status: 'ERROR', reason: 'Could not create an invoice. Try again.' });
    } finally {
      release?.();
    }
    return true;
  }
  return false;
}

async function handleNip05(request, response, pathname, searchParams, headers, send) {
  if (request.method === 'GET' && pathname === '/.well-known/nostr.json') {
    // NIP-05: anyone may read it, from any site. With ?name= only that name is returned;
    // without it, return the whole public list.
    response.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=300',
    });
    if (!searchParams.has('name')) {
      const names = Object.fromEntries([...nip05Names].sort(([a], [b]) => a.localeCompare(b)).map(([name, entry]) => [name, entry.pubkey]));
      response.end(JSON.stringify({ names }));
      return true;
    }
    const name = cleanNip05Name(searchParams.get('name'));
    const entry = name ? nip05Names.get(name) : undefined;
    response.end(JSON.stringify({ names: entry ? { [name]: entry.pubkey } : {} }));
    return true;
  }
  if (request.method === 'GET' && pathname === '/nip05/check') {
    send(200, { domain: NIP05_DOMAIN, ...nip05Status(cleanNip05Name(searchParams.get('name'))) });
    return true;
  }
  if (request.method === 'GET' && pathname === '/nip05/people') {
    const people = await peopleAt(searchParams.get('domain')?.toLowerCase());
    if (!people) throw new HttpError(400, 'Bad domain');
    send(200, { people });
    return true;
  }
  if (request.method === 'GET' && pathname === '/nip05/lookup') {
    const pubkey = String(searchParams.get('pubkey') ?? '');
    const name = HEX64.test(pubkey) ? nip05ByPubkey.get(pubkey) : undefined;
    send(200, { domain: NIP05_DOMAIN, name: name ?? null });
    return true;
  }
  if (request.method === 'POST' && (pathname === '/nip05/register' || pathname === '/nip05/release')) {
    const raw = await readRaw(request);
    const pubkey = verifyHttpAuth(request, pathname, 'POST', raw);
    const current = nip05ByPubkey.get(pubkey);
    if (pathname === '/nip05/release') {
      if (current) {
        lightningAliases.delete(nip05Names.get(current)?.lightningName);
        nip05Names.delete(current);
        nip05ByPubkey.delete(pubkey);
        saveNip05();
      }
      send(200, { ok: true });
      return true;
    }
    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new HttpError(400, 'Invalid JSON');
    }
    const name = cleanNip05Name(body?.name);
    if (current && current === name) {
      send(200, { name, nip05: `${name}@${NIP05_DOMAIN}` });
      return true;
    }
    const status = nip05Status(name);
    if (!status.available) throw new HttpError(409, status.reason);
    const previous = current ? nip05Names.get(current) : undefined;
    if (current) nip05Names.delete(current);
    nip05Names.set(name, { ...previous, pubkey, createdAt: Math.floor(Date.now() / 1000) });
    nip05ByPubkey.set(pubkey, name);
    saveNip05();
    log('NIP-05 name', name, current ? `(was ${current})` : '(new)');
    send(200, { name, nip05: `${name}@${NIP05_DOMAIN}` });
    return true;
  }
  return false;
}

function corsHeaders(request) {
  const origin = request.headers.origin;
  const allowed = ALLOWED_ORIGINS.includes('*') ? '*' : origin && ALLOWED_ORIGINS.includes(origin) ? origin : undefined;
  return {
    ...(allowed ? { 'Access-Control-Allow-Origin': allowed, Vary: 'Origin' } : {}),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

/* ----------------------------------- games ---------------------------------- */

const games = openGames(path.join(DATA_DIR, 'received.sqlite'), zapKey);
const gamePool = new SimplePool({ maxWaitForConnection: 5000, websocketImplementation: QuietWebSocket });
/** game id -> the check in progress or just done, so a burst of requests replays a game once. */
const gameChecks = new Map();
const publishGameEvent = (event, relays = ZAP_RELAYS) => publishZap(event, relays, Date.now() + 20_000, () => {})?.catch(() => log('Could not publish a game event.'));
setTimeout(() => publishGameEvent(games.profile()), 4000).unref();

/** The nostrPubkey of the Lightning service behind a person's lightning address (NIP-57), if any. */
async function lightningIssuer(pubkey) {
  try {
    const profiles = await gamePool.querySync(GAME_RELAYS, { kinds: [0], authors: [pubkey] }, { maxWait: 5000 });
    const profile = profiles.filter(event => event.pubkey === pubkey && verifyEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];
    const address = String(JSON.parse(profile?.content ?? '{}').lud16 ?? '').trim().toLowerCase();
    const match = /^([a-z0-9._+-]{1,64})@([a-z0-9.-]{1,253})$/.exec(address);
    if (!match) return undefined;
    const { status, body } = await fetchPublic(`https://${match[2]}/.well-known/lnurlp/${match[1]}`, { maxBytes: 16_384, accept: 'application/json' });
    if (status !== 200) return undefined;
    const data = JSON.parse(body.toString('utf8'));
    return data?.allowsNostr === true && HEX64.test(data.nostrPubkey ?? '') ? data.nostrPubkey : undefined;
  } catch {
    return undefined;
  }
}

/** Replay a game from the relays and award what it earned. */
async function checkGame(id) {
  const [found, moves, receipts] = await Promise.all([
    gamePool.querySync(GAME_RELAYS, { ids: [id] }, { maxWait: 6000 }),
    gamePool.querySync(GAME_RELAYS, { kinds: [GAME_KIND], '#e': [id], limit: MAX_GAME_EVENTS }, { maxWait: 6000 }),
    gamePool.querySync([...new Set([...GAME_RELAYS, ...ZAP_RELAYS])], { kinds: [9735], '#e': [id], limit: 100 }, { maxWait: 6000 }),
  ]);
  const start = found.find(event => event.id === id && verifyEvent(event));
  const setup = start && parseStart(start);
  if (!setup) throw new HttpError(404, 'Game not found');
  let state = replayGame(setup, moves, verifyEvent, games.pubkey);
  // Hokm: deal what the game is owed. Once it is over that shows the deck, which settles the result.
  const dealt = games.dealHokm(state);
  for (const event of dealt.fresh) publishGameEvent(event, GAME_RELAYS);
  if (dealt.events.length) state = replayGame(setup, [...moves, ...dealt.events], verifyEvent, games.pubkey);
  const result = () => ({
    dealt: dealt.events,
    finished: state.finished,
    winners: state.winners,
    awards: games.awards(id),
    points: Object.fromEntries(setup.players.map(player => [player, games.totals(player)])),
  });
  if (!state.finished) return result();
  const ranks = new Map();
  for (const event of await gamePool.querySync([BRAINSTORM.relay], { kinds: [30382], authors: [BRAINSTORM.pubkey], '#d': setup.players }, { maxWait: 6000 })) {
    const subject = event.tags.find(([name]) => name === 'd')?.[1];
    if (subject && setup.players.includes(subject) && verifyEvent(event)) ranks.set(subject, Math.max(ranks.get(subject) ?? 0, rankOf(event)));
  }
  const issuers = new Map();
  if (receipts.length) {
    for (const winner of state.winners) {
      const issuer = await lightningIssuer(winner);
      if (issuer) issuers.set(winner, issuer);
    }
  }
  for (const player of games.settle(state, receipts, ranks, issuers, verifyEvent)) publishGameEvent(games.assertion(player));
  return result();
}

async function handleGames(request, pathname, searchParams, headers, send) {
  if (request.method === 'GET' && pathname === '/games/points') {
    headers['Access-Control-Allow-Origin'] = '*';
    const pubkey = String(searchParams.get('pubkey') ?? '');
    if (!HEX64.test(pubkey)) throw new HttpError(400, 'Invalid pubkey.');
    send(200, { issuer: games.pubkey, ...games.totals(pubkey) });
    return true;
  }
  // The app signs requests with this clock, so a device whose own clock is off can still be let in.
  if (request.method === 'GET' && pathname === '/time') {
    headers['Access-Control-Allow-Origin'] = '*';
    headers['Cache-Control'] = 'no-store';
    send(200, { now: Date.now() / 1000 });
    return true;
  }
  if (request.method === 'GET' && pathname === '/games/key') {
    headers['Access-Control-Allow-Origin'] = '*';
    headers['Cache-Control'] = 'public, max-age=86400';
    send(200, { pubkey: games.pubkey });
    return true;
  }
  // `/games/deal` is the same check under the name a game of Hokm asks for: it deals, then awards.
  if (request.method === 'POST' && (pathname === '/games/award' || pathname === '/games/deal')) {
    const { game } = await readBody(request);
    if (typeof game !== 'string' || !HEX64.test(game)) throw new HttpError(400, 'Invalid game.');
    const now = Date.now();
    for (const [id, check] of gameChecks) if (now - check.at > 5000) gameChecks.delete(id);
    let check = gameChecks.get(game);
    if (!check) {
      if (gameChecks.size >= 64) throw new HttpError(503, 'Busy');
      check = { at: now, result: checkGame(game) };
      gameChecks.set(game, check);
      check.result.catch(() => gameChecks.delete(game));
    }
    send(200, { issuer: games.pubkey, ...(await check.result) });
    return true;
  }
  return false;
}

/* ------------------------- invites, live video, speed ------------------------ */

const extrasDb = new DatabaseSync(path.join(DATA_DIR, 'received.sqlite'));
extrasDb.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2000;');
const invites = openInvites(extrasDb, zapKey);
const metrics = openMetrics(extrasDb);
const live = LIVE_API ? openLive({ secret: zapKey, origin: historyHostBase, api: LIVE_API }) : undefined;
const extrasBudget = openBudget();
const DAY_MS = 24 * 60 * 60 * 1000;
setTimeout(() => { if (supporterWalletActive()) publishBadgeEvent(invites.definition()); }, 5000).unref();
metrics.clean();
setInterval(() => { extrasBudget.sweep(); metrics.clean(); }, 60 * 60_000).unref();
if (live) setInterval(() => live.sweep().catch(() => {}), 60_000).unref();

const CARD_RELAYS = [...new Set([...GAME_RELAYS, ...ZAP_RELAYS])];
/** What the relays have, without waiting for the slow ones: apps give up on a card after a few seconds. */
const shareCards = openShareCards((filter) => new Promise((resolve) => {
  const found = [];
  let settling;
  let subscription;
  const finish = () => {
    clearTimeout(settling);
    clearTimeout(limit);
    resolve(found);
    subscription?.close();
  };
  const limit = setTimeout(finish, 2500);
  subscription = gamePool.subscribeMany(CARD_RELAYS, filter, {
    // A newer version may come from another relay a moment later.
    onevent: (event) => { found.push(event); settling ??= setTimeout(finish, filter.ids ? 0 : 400); },
    oneose: finish,
  });
}), { resolve: resolveNip05 });

/* --------------------------------- mini apps -------------------------------- */

const webxdc = openWebxdc({
  download: (url, maxBytes) => withPreviewSlot(async () => {
    const result = await fetchPublic(url, { maxBytes, truncate: false, accept: '*/*', signal: AbortSignal.timeout(60_000) });
    if (result.status !== 200) throw new Error('No file');
    return result.body;
  }),
});

/** Files of small apps (webxdc.js here): first prepared by the app that shows them, then read by its frame. */
async function handleWebxdc(request, response, pathname, searchParams, headers, send) {
  if (request.method === 'POST' && pathname === '/xdc') {
    const url = cleanPreviewUrl(searchParams.get('url'));
    const hash = String(searchParams.get('x') ?? '');
    if (!url || !APP_HASH.test(hash)) throw new HttpError(400, 'Bad app');
    if (!extrasBudget.take(`xdc:${networkOf(clientAddress(request))}`, 120, DAY_MS)) throw new HttpError(429, 'Too many requests');
    try { await webxdc.prepare(url, hash); }
    catch (error) { throw error instanceof HttpError ? error : new HttpError(422, 'Could not open this app'); }
    send(200, { ok: true });
    return true;
  }
  const match = request.method === 'GET' && /^\/xdc\/([0-9a-f]{64})\/(.+)$/.exec(pathname);
  if (!match) return false;
  // A stranger's page never opens as a page of this server: only inside the app.
  if (request.headers['sec-fetch-dest'] === 'document') throw new HttpError(403, 'Open it in nostr.buzz');
  let name;
  try { name = decodeURIComponent(match[2]); } catch { throw new HttpError(400, 'Bad name'); }
  const file = await webxdc.file(match[1], name).catch(() => undefined);
  if (!file) throw new HttpError(404, 'Not found');
  const base = `${request.headers['x-forwarded-proto'] === 'http' || isLocalHost(request.headers.host) ? 'http' : 'https'}://${request.headers.host}/xdc/${match[1]}/`;
  response.writeHead(200, {
    // The frame has no origin, so its own files count as another site's.
    'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin',
    'Content-Type': file.type, 'Content-Length': file.body.length, 'Cache-Control': name.endsWith('webxdc.js') ? 'no-cache' : 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex',
    'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': appPolicy(base, APP_FRAMES),
  });
  response.end(file.body);
  return true;
}
const isLocalHost = (host) => /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host ?? '');
/** Where the app itself runs: the site, the desktop apps and a developer's own computer. */
const APP_FRAMES = ['https://nostr.buzz', 'tauri://localhost', 'https://tauri.localhost', 'http://tauri.localhost', 'http://localhost:*', 'http://127.0.0.1:*'];

async function handleExtras(request, pathname, searchParams, headers, send) {
  const network = networkOf(clientAddress(request));
  if (request.method === 'GET' && pathname === '/invites') {
    const pubkey = String(searchParams.get('pubkey') ?? '');
    if (!HEX64.test(pubkey)) throw new HttpError(400, 'Invalid pubkey.');
    send(200, invites.lookup(pubkey));
    return true;
  }
  if (request.method === 'POST' && pathname === '/invites/accept') {
    const raw = await readRaw(request);
    const invitee = verifyHttpAuth(request, pathname, 'POST', raw);
    // Accounts cost nothing to make: a household has a few new ones a day, not dozens.
    if (!extrasBudget.take(`invite:${network}`, 5, DAY_MS)) throw new HttpError(429, 'Too many requests');
    const { ok, award } = invites.accept(invitee, parseJson(raw)?.inviter);
    if (award && supporterWalletActive()) publishBadgeEvent(award);
    send(200, { ok });
    return true;
  }
  if (request.method === 'POST' && pathname === '/live/start') {
    if (!live) throw new HttpError(503, 'Live video is off.');
    const raw = await readRaw(request);
    const pubkey = verifyHttpAuth(request, pathname, 'POST', raw);
    if (!extrasBudget.take(`live:${network}`, 20, DAY_MS)) throw new HttpError(429, 'Too many requests');
    let started;
    try { started = await live.start(pubkey); }
    catch { throw new HttpError(503, "Live video isn't available right now."); }
    if (!started) throw new HttpError(503, 'Too many live streams right now. Try again later.');
    send(200, started);
    return true;
  }
  // MediaMTX asks here before it takes a stream. The answer only says whether a pass is good.
  if (request.method === 'POST' && pathname === '/live/auth') {
    send(live?.allows(parseJson(await readRaw(request))) ? 200 : 401, {});
    return true;
  }
  // From people who chose to share how fast the app is for them (metrics.js).
  if (request.method === 'POST' && pathname === '/metrics') {
    const raw = await readRaw(request);
    if (raw.length <= 2048 && extrasBudget.take(`metrics:${network}`, 60, DAY_MS)) metrics.record(parseJson(raw));
    send(200, {});
    return true;
  }
  if (request.method === 'GET' && pathname === '/metrics/summary') {
    send(200, metrics.summary(Math.min(90, Math.max(1, Math.trunc(Number(searchParams.get('days'))) || 7))));
    return true;
  }
  return false;
}

function parseJson(raw) {
  try {
    const value = JSON.parse(raw.toString('utf8'));
    return value && typeof value === 'object' ? value : undefined;
  } catch {
    return undefined;
  }
}

const server = http.createServer(async (request, response) => {
  const headers = { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const send = (status, value) => {
    response.writeHead(status, headers);
    response.end(JSON.stringify(value));
  };
  try {
    if (request.method === 'OPTIONS') {
      response.writeHead(204, headers);
      response.end();
      return;
    }
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
    // One small app is made of many files: its reads are counted on their own.
    if (request.method === 'GET' && pathname.startsWith('/xdc/')) rateLimit(`xdc ${clientAddress(request)}`, 3000);
    else rateLimit(clientAddress(request));
    if (request.method === 'POST' && pathname === '/dm-read/session') {
      const raw = await readRaw(request);
      const owner = verifyHttpAuth(request, pathname, 'POST', raw, historyHostBase + pathname);
      send(200, dmReads.session(owner));
      return;
    }
    if (request.method === 'POST' && pathname === '/dm-read/sync') {
      const owner = dmReads.authenticate(request.headers.authorization);
      if (!owner) throw new HttpError(401, 'Read session expired.');
      const result = dmReads.sync(owner, await readBody(request));
      if (!result) throw new HttpError(400, 'Invalid read markers.');
      send(200, result);
      return;
    }
    if (await handleNip05(request, response, pathname, searchParams, headers, send)) return;
    if (await handleLightning(request, response, pathname, searchParams, headers, send)) return;
    if (await handleGames(request, pathname, searchParams, headers, send)) return;
    if (await handleWebxdc(request, response, pathname, searchParams, headers, send)) return;
    if (await handleExtras(request, pathname, searchParams, headers, send)) return;
    // What a nostr.buzz link shows in other apps. Caddy sends only their preview fetchers here.
    if ((request.method === 'GET' || request.method === 'HEAD') && pathname.startsWith('/share-card/')) {
      const html = await shareCards.page(pathname.slice('/share-card'.length));
      if (!html) throw new HttpError(404, 'Not found');
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'Content-Security-Policy': "default-src 'none'" });
      response.end(request.method === 'HEAD' ? undefined : html);
      return;
    }
    if (request.method === 'POST' && pathname === '/nip05/verify') {
      const body = await readBody(request);
      const names = Array.isArray(body?.names) ? [...new Set(body.names)].slice(0, 50) : [];
      const pubkeys = {};
      // Slow sites must not hold the whole answer back: what is not known in time is left out.
      const slow = new Promise(resolve => setTimeout(resolve, 5000).unref());
      await Promise.race([slow, Promise.all(names.map(async (name) => { pubkeys[String(name)] = await resolveNip05(name); }))]);
      send(200, { pubkeys: { ...pubkeys } });
      return;
    }
    if (request.method === 'GET' && pathname === '/preview') {
      const preview = await linkPreview(searchParams.get('url'));
      headers['Cache-Control'] = 'public, max-age=3600';
      send(200, preview);
      return;
    }
    if (request.method === 'GET' && pathname.startsWith('/favicon/')) {
      await sendIcon(pathname.slice('/favicon/'.length).toLowerCase(), response, corsHeaders(request));
      return;
    }
    if (request.method === 'GET' && /^\/card\/[^/]+\.png$/.test(pathname)) {
      await sendCardImage(pathname.slice('/card'.length, -'.png'.length), response, corsHeaders(request));
      return;
    }
    if (request.method === 'POST' && pathname === '/preview/forget') {
      send(200, forgetPreview(request, searchParams.get('url')));
      return;
    }
    if (request.method === 'GET' && pathname === '/preview/image') {
      await sendPreviewImage(searchParams.get('url'), response, corsHeaders(request));
      return;
    }
    const handler = routes[`${request.method} ${pathname}`];
    if (!handler) throw new HttpError(404, 'Not found');
    const body = request.method === 'POST' ? await readBody(request) : {};
    send(200, await handler(body));
  } catch (error) {
    if (error instanceof HttpError) send(error.status, { error: error.message, code: error.code });
    else if (error instanceof ReadCapacityError) send(429, { error: 'Read sync capacity exceeded. Retry later.' });
    else {
      log('Request failed', error);
      send(500, { error: 'Internal error' });
    }
  }
});

/* -------------------------------- housekeeping ------------------------------- */

setInterval(() => {
  const now = Date.now();
  dmReads.prune();
  for (const [id, at] of seen) if (now - at > SEEN_TTL_MS) seen.delete(id);
  for (const [id, entry] of zapDeliveries) if (entry.until < Math.floor(now / 1000)) zapDeliveries.delete(id);
  for (const [id, entry] of ignored) if (now - entry.at > IGNORE_TTL_MS) ignored.delete(id);
  for (const [ip, entry] of hits) if (entry.resetAt < now) hits.delete(ip);
  let removed = false;
  for (const [token, sub] of subs) {
    if (now - (sub.seenAt ?? 0) > STALE_SUBSCRIPTION_MS) {
      subs.delete(token);
      removed = true;
    }
  }
  if (removed) {
    saveSubs();
    scheduleRefresh();
  }
}, 60_000).unref();

/** Reminders whose time came. Each push lives six hours, for a phone that is off. */
setInterval(() => {
  const due = takeDue(subs.values());
  if (!due.length) return;
  saveSubs();
  for (const { sub, id } of due) void deliver(sub, reminderPayload(id), 6 * 60 * 60);
}, 15_000).unref();

function shutdown() {
  try {
    writeJsonAtomic(SUBS_FILE, [...subs.values()], 0o600);
  } catch (error) {
    log('Could not save subscriptions', error);
  }
  saveRunState(false);
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

refresh();
server.listen(PORT, () => log(`nostr.buzz push server on :${PORT} with ${subs.size} devices`));
