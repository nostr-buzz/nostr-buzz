/**
 * nostr.buzz as a remote signer (NIP-46, a "bunker"): other Nostr apps log in with this account
 * and ask nostr.buzz to sign for it. The account's key never leaves here. The apps talk to a key
 * of the signer's own, over relays, and anything an app was not allowed yet is asked first.
 * It works while nostr.buzz is open; with several tabs, one of them answers.
 *
 * Saved per account: the signer's key, the connected apps with what each may do without asking,
 * and the one-time secret of the code shown in Settings.
 */
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { NSecSigner, type NostrEvent, type NostrSigner, type NPool } from '@nostrify/nostrify';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools';

import { t, tf } from '@/lib/i18n';
import { normalizeSecureRelayUrl, sanitizeUrl } from '@/lib/sanitize';
import { privateStore } from '@/lib/privateStore';

export const SIGNER_KIND = 24133;
/** Where the code from Settings tells apps to find this signer. */
export const SIGNER_RELAYS = ['wss://relay.nsec.app/', 'wss://nos.lol/'];

const MAX_APPS = 40;
const MAX_APP_RELAYS = 3;
const MAX_LISTEN_RELAYS = 10;
/** A code from Settings connects one app, within a day. */
const INVITE_LIFETIME = 24 * 60 * 60;
/** Requests older than this are left unanswered: the app has given up on them. */
const REQUEST_LIFETIME = 120;
/** How long a question waits for an answer. */
const ASK_TIMEOUT_MS = 120_000;
const HEX64 = /^[0-9a-f]{64}$/;

const now = () => Math.floor(Date.now() / 1000);
const randomHex = (bytes: number) => bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)));

export interface SignerApp {
  /** The app's own key, as it signs its requests. */
  client: string;
  /** As the app calls itself: a hint, never proof. */
  name?: string;
  url?: string;
  image?: string;
  relays: string[];
  /** What it may do without asking: `sign_event:<kind>`, `sign_event` (any kind), `nip44_decrypt`… */
  allowed: string[];
  connectedAt: number;
  usedAt?: number;
}

export interface SignerState {
  /** The signer's own secret key (hex). Not the account's. */
  key: string;
  apps: SignerApp[];
  invite?: { secret: string; until: number };
}

/* ---------------------------------- store ---------------------------------- */

const STORAGE_PREFIX = 'nostr-buzz:signer:';
const CHANGED = 'nostr-buzz:signer-changed';

export const signerStorageKey = (account: string) => STORAGE_PREFIX + account;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const unique = <T,>(values: T[]) => [...new Set(values)];

function secureRelays(values: string[]): string[] {
  return unique(values.map((relay) => normalizeSecureRelayUrl(relay)).filter((relay): relay is string => !!relay)).slice(0, MAX_APP_RELAYS);
}

function label(value: unknown, max = 60): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  return text ? text.slice(0, max) : undefined;
}

function readApp(value: unknown): SignerApp | undefined {
  if (!isRecord(value) || typeof value.client !== 'string' || !HEX64.test(value.client)) return undefined;
  const relays = secureRelays(strings(value.relays));
  if (!relays.length) return undefined;
  return {
    client: value.client,
    name: label(value.name),
    url: sanitizeUrl(typeof value.url === 'string' ? value.url : undefined),
    image: sanitizeUrl(typeof value.image === 'string' ? value.image : undefined),
    relays,
    allowed: parsePermissions(strings(value.allowed).join(',')),
    connectedAt: typeof value.connectedAt === 'number' ? value.connectedAt : 0,
    usedAt: typeof value.usedAt === 'number' ? value.usedAt : undefined,
  };
}

/** The saved state, from its stored text. */
export function parseSignerState(raw: string | null | undefined): SignerState | undefined {
  if (!raw) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || typeof value.key !== 'string' || !HEX64.test(value.key)) return undefined;
    const apps = Array.isArray(value.apps) ? value.apps.map(readApp).filter((app): app is SignerApp => !!app) : [];
    const invite = isRecord(value.invite) && typeof value.invite.secret === 'string' && typeof value.invite.until === 'number'
      ? { secret: value.invite.secret, until: value.invite.until }
      : undefined;
    return { key: value.key, apps, invite };
  } catch {
    return undefined;
  }
}

export function readSigner(account: string): SignerState | undefined {
  return parseSignerState(privateStore.getItem(signerStorageKey(account)));
}

function writeSigner(account: string, state: SignerState) {
  privateStore.setItem(signerStorageKey(account), JSON.stringify(state));
  window.dispatchEvent(new Event(CHANGED));
}

function updateSigner(account: string, change: (state: SignerState) => SignerState): SignerState | undefined {
  const state = readSigner(account);
  if (!state) return undefined;
  const next = change(state);
  writeSigner(account, next);
  return next;
}

/** The saved state's text, for `useSyncExternalStore`. */
export function signerSnapshot(account: string | undefined): string | null {
  return account ? privateStore.getItem(signerStorageKey(account)) : null;
}

export function subscribeSigner(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith(STORAGE_PREFIX)) listener();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(CHANGED, listener);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CHANGED, listener);
  };
}

function ensureSigner(account: string): SignerState {
  const saved = readSigner(account);
  if (saved) return saved;
  const state: SignerState = { key: bytesToHex(generateSecretKey()), apps: [] };
  writeSigner(account, state);
  return state;
}

export const signerPubkey = (state: SignerState) => getPublicKey(hexToBytes(state.key));
const signerOf = (state: SignerState) => new NSecSigner(hexToBytes(state.key));

function saveApp(account: string, app: SignerApp) {
  updateSigner(account, (state) => ({
    ...state,
    apps: [app, ...state.apps.filter((saved) => saved.client !== app.client)].slice(0, MAX_APPS),
  }));
}

export function removeSignerApp(account: string, client: string) {
  updateSigner(account, (state) => ({ ...state, apps: state.apps.filter((app) => app.client !== client) }));
}

function allowForApp(account: string, client: string, permission: string) {
  updateSigner(account, (state) => ({
    ...state,
    apps: state.apps.map((app) => app.client === client ? { ...app, allowed: unique([...app.allowed, permission]) } : app),
  }));
}

function markUsed(account: string, client: string) {
  const app = readSigner(account)?.apps.find((saved) => saved.client === client);
  // At most once a minute: every request would otherwise write to storage.
  if (!app || (app.usedAt && now() - app.usedAt < 60)) return;
  updateSigner(account, (state) => ({
    ...state,
    apps: state.apps.map((saved) => saved.client === client ? { ...saved, usedAt: now() } : saved),
  }));
}

/** True while the signer has something to answer: a connected app, or a code that is still good. */
export function signerIsActive(state: SignerState | undefined): boolean {
  return !!state && (state.apps.length > 0 || (!!state.invite && state.invite.until > now()));
}

/** Every relay the signer listens on. */
export function listenRelays(state: SignerState): string[] {
  return unique([...SIGNER_RELAYS, ...state.apps.flatMap((app) => app.relays)]).slice(0, MAX_LISTEN_RELAYS);
}

/* ------------------------------ codes and links ----------------------------- */

/**
 * The `bunker://` code that logs another app in with this account, while its secret is good: it
 * works once, within a day. `ensureInvite` makes the next one.
 */
export function bunkerCode(state: SignerState | undefined): string | undefined {
  const invite = state?.invite;
  if (!state || !invite || invite.until <= now()) return undefined;
  const query = [...SIGNER_RELAYS.map((relay) => 'relay=' + encodeURIComponent(relay)), 'secret=' + invite.secret];
  return `bunker://${signerPubkey(state)}?${query.join('&')}`;
}

/** Saves a new one-time secret for the code, unless the current one is still good. */
export function ensureInvite(account: string) {
  const state = ensureSigner(account);
  if (state.invite && state.invite.until > now()) return;
  writeSigner(account, { ...state, invite: { secret: randomHex(16), until: now() + INVITE_LIFETIME } });
}

export interface ConnectLink {
  client: string;
  relays: string[];
  secret: string;
  permissions: string[];
  name?: string;
  url?: string;
  image?: string;
}

/** Kinds that decide where money goes (subscriptions, the ecash wallet and its tips): asked about every time. */
export const ALWAYS_ASK: ReadonlySet<number> = new Set([7001, 7375, 7376, 10019, 17375]);

const PERMISSION = /^(sign_event(:\d{1,5})?|nip04_encrypt|nip04_decrypt|nip44_encrypt|nip44_decrypt)$/;

/** Requested permissions, from `nip44_encrypt,sign_event:1`; anything unknown is left out. */
export function parsePermissions(value: string | undefined): string[] {
  if (!value) return [];
  return unique(value.split(',').map((item) => item.trim()).filter((item) => PERMISSION.test(item))).slice(0, 60);
}

function appDetails(source: Record<string, unknown>): Pick<SignerApp, 'name' | 'url' | 'image'> {
  return {
    name: label(source.name),
    url: sanitizeUrl(typeof source.url === 'string' ? source.url : undefined),
    image: sanitizeUrl(typeof source.image === 'string' ? source.image : undefined),
  };
}

/** Reads a `nostrconnect://` link from an app; throws a message for the person otherwise. */
export function parseConnectLink(text: string): ConnectLink {
  const match = /^nostrconnect:\/\/([0-9a-fA-F]{64})\?(.+)$/.exec(text.trim());
  if (!match) throw new Error(t('This is not a nostrconnect link.'));
  const params = new URLSearchParams(match[2]);
  const relays = secureRelays(params.getAll('relay'));
  const secret = params.get('secret') ?? '';
  if (!relays.length || !secret || secret.length > 256) throw new Error(t('This link is incomplete. Get a new one from the app.'));
  let details = appDetails(Object.fromEntries(params));
  // Older apps put their name in a `metadata` JSON instead.
  const metadata = params.get('metadata');
  if (!details.name && metadata) {
    try {
      const parsed: unknown = JSON.parse(metadata);
      if (isRecord(parsed)) details = appDetails(parsed);
    } catch {
      // Not JSON: no name then.
    }
  }
  return { client: match[1].toLowerCase(), relays, secret, permissions: parsePermissions(params.get('perms') ?? undefined), ...details };
}

/* --------------------------------- labels ---------------------------------- */

const KIND_LABELS: Record<number, string> = {
  0: 'Profile',
  1: 'Post',
  3: 'Follow list',
  4: 'Private message',
  5: 'Deletion',
  6: 'Repost',
  7: 'Reaction',
  9: 'Group message',
  13: 'Private message',
  14: 'Private message',
  16: 'Repost',
  20: 'Photo',
  1059: 'Private message',
  1111: 'Comment',
  9734: 'Zap',
  9735: 'Zap',
  9802: 'Highlight',
  10000: 'Mute list',
  10002: 'Relay list',
  10050: 'Inbox relays',
  22242: 'Relay login',
  24242: 'File upload',
  27235: 'Website login',
  30023: 'Article',
  30078: 'App data',
};

export function kindLabel(kind: number): string {
  const name = KIND_LABELS[kind];
  return name ? t(name) : tf('Kind {kind}', { kind });
}

/** What a permission lets an app do, in a few words. */
export function permissionLabel(permission: string): string {
  if (permission === 'sign_event') return t('Sign anything');
  const kind = /^sign_event:(\d+)$/.exec(permission);
  if (kind) return tf('Sign: {kind}', { kind: kindLabel(Number(kind[1])) });
  return permission.endsWith('_decrypt') ? t('Read private messages') : t('Send private messages');
}

/** The permissions, as distinct lines to show. */
export function permissionLabels(permissions: string[]): string[] {
  return unique(permissions.map(permissionLabel));
}

export function appHost(app: { url?: string }): string | undefined {
  try {
    return app.url ? new URL(app.url).host : undefined;
  } catch {
    return undefined;
  }
}

/* ------------------------------- connecting -------------------------------- */

/** Relays the host is subscribed to (in this tab), so a new connection can wait for them. */
const listening = new Set<string>();
const listeners = new Set<() => void>();

function setListening(relay: string, on: boolean) {
  if (on) listening.add(relay);
  else listening.delete(relay);
  for (const listener of listeners) listener();
}

function whenListening(relays: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      listeners.delete(check);
      resolve();
    };
    const check = () => {
      if (relays.some((relay) => listening.has(relay))) done();
    };
    const timer = setTimeout(done, timeoutMs);
    listeners.add(check);
    check();
  });
}

/**
 * Connects the app behind a `nostrconnect://` link: saved with the permissions it asked for, then
 * told so on its relays. Waits until this signer listens there, since the app asks right away.
 */
export async function acceptConnectLink(account: string, link: ConnectLink, pool: NPool): Promise<void> {
  const state = ensureSigner(account);
  saveApp(account, {
    client: link.client, name: link.name, url: link.url, image: link.image,
    relays: link.relays, allowed: link.permissions, connectedAt: now(), usedAt: now(),
  });
  try {
    await whenListening(link.relays, 6000);
    const own = signerOf(state);
    const content = await own.nip44.encrypt(link.client, JSON.stringify({ id: randomHex(8), result: link.secret }));
    const event = await own.signEvent({ kind: SIGNER_KIND, content, tags: [['p', link.client]], created_at: now() });
    await pool.event(event, { relays: link.relays, signal: AbortSignal.timeout(10_000) });
  } catch (reason) {
    removeSignerApp(account, link.client);
    throw reason;
  }
}

/* --------------------------------- serving --------------------------------- */

export type SignerQuestion =
  | { type: 'connect'; app: Pick<SignerApp, 'name' | 'url' | 'image'>; permissions: string[] }
  | { type: 'sign'; app: SignerApp; kind: number; content: string }
  | { type: 'decrypt' | 'encrypt'; app: SignerApp };

export interface SignerAnswer {
  allow: boolean;
  /** Don't ask this app again for the same thing. */
  always: boolean;
}

export type AskSigner = (question: SignerQuestion, signal: AbortSignal) => Promise<SignerAnswer>;

interface SignerRequest {
  id: string;
  method: string;
  params: string[];
}

function parseRequest(text: string): SignerRequest | undefined {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.method !== 'string' || value.id.length > 128) return undefined;
  const params = Array.isArray(value.params)
    ? value.params.map((param: unknown) => typeof param === 'string' ? param : JSON.stringify(param) ?? '')
    : [];
  return { id: value.id, method: value.method, params };
}

interface EventTemplate {
  kind: number;
  content: string;
  tags: string[][];
  created_at: number;
}

function parseTemplate(text: string | undefined): EventTemplate | undefined {
  if (!text || text.length > 512_000) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const { kind, content, tags, created_at: createdAt } = value;
  if (typeof kind !== 'number' || !Number.isInteger(kind) || kind < 0 || kind > 65535) return undefined;
  if (typeof content !== 'string') return undefined;
  if (!Array.isArray(tags) || !tags.every((tag: unknown) => Array.isArray(tag) && tag.every((item: unknown) => typeof item === 'string'))) {
    return undefined;
  }
  return {
    kind,
    content,
    tags: tags as string[][],
    created_at: typeof createdAt === 'number' && Number.isInteger(createdAt) && createdAt > 0 ? createdAt : now(),
  };
}

const CIPHER_METHODS = ['nip04_encrypt', 'nip04_decrypt', 'nip44_encrypt', 'nip44_decrypt'];

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

interface ServeOptions {
  account: string;
  /** The account's own signer, current at each request. */
  user: () => NostrSigner | undefined;
  pool: NPool;
  ask: AskSigner;
  signal: AbortSignal;
}

/** Answers the apps' requests on every relay the signer listens on, until `signal` ends it. */
export async function serveSigner({ account, user, pool, ask, signal }: ServeOptions): Promise<void> {
  const state = readSigner(account);
  if (!state) return;
  const own = signerOf(state);
  const me = signerPubkey(state);
  const seen = new Set<string>();

  const respond = async (client: string, relays: string[], scheme: 'nip04' | 'nip44', id: string, result: string, error?: string) => {
    if (signal.aborted) return;
    const content = await own[scheme].encrypt(client, JSON.stringify(error ? { id, result, error } : { id, result }));
    const event = await own.signEvent({ kind: SIGNER_KIND, content, tags: [['p', client]], created_at: now() });
    await pool.event(event, { relays, signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) }).catch(() => undefined);
  };

  const question = (asked: SignerQuestion) => ask(asked, AbortSignal.any([signal, AbortSignal.timeout(ASK_TIMEOUT_MS)]))
    .catch((): SignerAnswer => ({ allow: false, always: false }));

  const connect = async (client: string, request: SignerRequest, scheme: 'nip04' | 'nip44') => {
    const [target, secret, permissions, metadata] = request.params;
    if (target && target.toLowerCase() !== me) return;
    const reply = (result: string, error?: string) => respond(client, SIGNER_RELAYS, scheme, request.id, result, error);
    const invite = readSigner(account)?.invite;
    if (!invite || !secret || invite.secret !== secret || invite.until <= now()) {
      await reply('', 'Invalid or used secret. Get a new code from nostr.buzz.');
      return;
    }
    // A code connects one app: spent before asking, so a second app can't use it meanwhile.
    updateSigner(account, (saved) => ({ ...saved, invite: undefined }));
    let details: Pick<SignerApp, 'name' | 'url' | 'image'> = {};
    try {
      const parsed: unknown = metadata ? JSON.parse(metadata) : undefined;
      if (isRecord(parsed)) details = appDetails(parsed);
    } catch {
      // No details: the app shows as unnamed.
    }
    const allowed = parsePermissions(permissions);
    const answer = await question({ type: 'connect', app: details, permissions: allowed });
    if (!answer.allow) {
      await reply('', 'Rejected');
      return;
    }
    saveApp(account, { client, ...details, relays: SIGNER_RELAYS, allowed, connectedAt: now(), usedAt: now() });
    await reply('ack');
  };

  const handle = async (event: NostrEvent) => {
    if (event.kind !== SIGNER_KIND || event.created_at < now() - REQUEST_LIFETIME || event.content.length > 1_000_000) return;
    if (!event.tags.some(([name, value]) => name === 'p' && value === me) || !verifyEvent(event)) return;
    const scheme = event.content.includes('?iv=') ? 'nip04' : 'nip44';
    let request: SignerRequest | undefined;
    try {
      request = parseRequest(await own[scheme].decrypt(event.pubkey, event.content));
    } catch {
      return;
    }
    if (!request) return;

    const app = readSigner(account)?.apps.find((saved) => saved.client === event.pubkey);
    if (!app) {
      // Strangers get no answer, except a code's own connection.
      if (request.method === 'connect') await connect(event.pubkey, request, scheme);
      return;
    }

    const { id, method, params } = request;
    const reply = (result: string, error?: string) => respond(app.client, app.relays, scheme, id, result, error);
    const signer = user();
    if (!signer) return;
    markUsed(account, app.client);

    switch (method) {
      case 'connect':
        return reply('ack');
      case 'ping':
        return reply('pong');
      case 'get_public_key':
        return reply(account);
      case 'switch_relays':
        return reply('null');
      case 'logout':
        await reply('ack');
        removeSignerApp(account, app.client);
        return;
      case 'sign_event': {
        const template = parseTemplate(params[0]);
        if (!template) return reply('', 'Invalid event');
        const allowed = !ALWAYS_ASK.has(template.kind) && (app.allowed.includes('sign_event') || app.allowed.includes(`sign_event:${template.kind}`));
        if (!allowed) {
          const answer = await question({ type: 'sign', app, kind: template.kind, content: template.content });
          if (!answer.allow) return reply('', 'Rejected');
          if (answer.always && !ALWAYS_ASK.has(template.kind)) allowForApp(account, app.client, `sign_event:${template.kind}`);
        }
        try {
          const signed = await signer.signEvent(template);
          if (signed.pubkey !== account) return reply('', 'Signed by another account');
          return reply(JSON.stringify(signed));
        } catch {
          return reply('', 'Could not sign');
        }
      }
      default: {
        if (!CIPHER_METHODS.includes(method)) return reply('', `Unsupported method: ${method}`);
        const cipher = method.startsWith('nip04') ? signer.nip04 : signer.nip44;
        if (!cipher) return reply('', 'Not supported by this account');
        const [peer, text] = params;
        if (!peer || !HEX64.test(peer) || typeof text !== 'string' || text.length > 1_000_000) return reply('', 'Invalid parameters');
        const decrypt = method.endsWith('_decrypt');
        if (!app.allowed.includes(method)) {
          const answer = await question({ type: decrypt ? 'decrypt' : 'encrypt', app });
          if (!answer.allow) return reply('', 'Rejected');
          if (answer.always) allowForApp(account, app.client, method);
        }
        try {
          return reply(decrypt ? await cipher.decrypt(peer, text) : await cipher.encrypt(peer, text));
        } catch {
          return reply('', decrypt ? 'Could not decrypt' : 'Could not encrypt');
        }
      }
    }
  };

  const listen = async (relay: string) => {
    while (!signal.aborted) {
      try {
        const filter = { kinds: [SIGNER_KIND], '#p': [me], since: now() - 30 };
        for await (const message of pool.relay(relay).req([filter], { signal })) {
          if (message[0] === 'EOSE') setListening(relay, true);
          if (message[0] === 'CLOSED') break;
          if (message[0] !== 'EVENT') continue;
          const event = message[2];
          if (seen.has(event.id)) continue;
          seen.add(event.id);
          if (seen.size > 2000) {
            const oldest = seen.values().next().value;
            if (oldest) seen.delete(oldest);
          }
          void handle(event).catch(() => undefined);
        }
      } catch {
        // The connection dropped: subscribe again below.
      } finally {
        setListening(relay, false);
      }
      await sleep(3000, signal);
    }
  };

  await Promise.all(listenRelays(state).map(listen));
}
