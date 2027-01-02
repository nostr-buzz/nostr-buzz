/**
 * App lock: a PIN (and, where the device has it, the face or fingerprint) before the app shows.
 *
 * It keeps out someone holding your unlocked phone. The PIN is never stored, only a salted hash
 * of it (PBKDF2), and the face or fingerprint is checked by the device itself through a passkey
 * made for this (WebAuthn, user verification required). While it is on, the keys saved here are
 * encrypted with the PIN, and with the passkey where it can give a secret (see keyVault.ts),
 * and the service worker gets no copy of the account's key. The messages, group keys and drafts
 * saved here are encrypted too (see dm/cache.ts and privateStore.ts).
 *
 * Locked chats (chatLock.ts) use the same PIN. When only they need one, it is saved on its own
 * (`chatPin`): the app itself then opens freely and nothing is encrypted with it.
 *
 * The app locks when it starts, and when it comes back after being away longer than the
 * chosen time. A reload (an update, say) right after use does not lock it again.
 */

import { locale } from '@/lib/i18n';
import { anyLockedChats, closeChats, forgetLockedChats, setChatLocked } from '@/lib/chatLock';
import { forgetMessages, sealMessages, unsealMessages } from '@/lib/dm/cache';
import { keyVault } from '@/lib/keyVault';
import { forgetMovedFiles } from '@/lib/move/files';
import { forgetPrivateStore, sealPrivateStore, unsealPrivateStore } from '@/lib/privateStore';

/** Seconds the app may be away before it locks again. */
export const LOCK_AFTER = [0, 60, 300, 3600] as const;
export type LockAfter = (typeof LOCK_AFTER)[number];

export const PIN_LENGTHS = [4, 6] as const;
export type PinLength = (typeof PIN_LENGTHS)[number];

interface PinHash {
  salt: string;
  hash: string;
  iterations: number;
}

export interface LockConfig {
  v: 1;
  pin: PinHash;
  digits: PinLength;
  after: LockAfter;
  /** The passkey that unlocks with the face or fingerprint, when turned on. */
  credential?: string;
}

interface Attempts {
  failures: number;
  /** No PIN is taken before this (ms). */
  until: number;
}

const CONFIG_KEY = 'nostr-buzz:app-lock';
const CHAT_PIN_KEY = 'nostr-buzz:chat-lock';
const ATTEMPTS_KEY = 'nostr-buzz:app-lock:attempts';
/** When this tab last showed the app unlocked, so a reload doesn't ask again. */
const SEEN_KEY = 'nostr-buzz:app-lock:seen';
/** A reload this soon after use keeps the app open, whatever the chosen time. */
const RELOAD_GRACE = 15_000;
const ITERATIONS = 100_000;
/** Wrong PINs allowed before a wait, which doubles with each wrong PIN after. */
const FREE_TRIES = 5;
const FIRST_WAIT = 30_000;
const LONGEST_WAIT = 60 * 60_000;

const bytesToBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const base64ToBytes = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));

function read<T>(storage: Storage | undefined, key: string): T | undefined {
  try {
    const text = storage?.getItem(key);
    return text ? JSON.parse(text) as T : undefined;
  } catch {
    return undefined;
  }
}

function write(storage: Storage | undefined, key: string, value: unknown) {
  try {
    if (value === undefined) storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable: the lock still works for this session.
  }
}

const local = typeof localStorage === 'undefined' ? undefined : localStorage;
const session = typeof sessionStorage === 'undefined' ? undefined : sessionStorage;

function validConfig(value: LockConfig | undefined): LockConfig | undefined {
  return value?.v === 1 && typeof value.pin?.hash === 'string' && typeof value.pin.salt === 'string'
    && PIN_LENGTHS.includes(value.digits) && LOCK_AFTER.includes(value.after)
    ? value : undefined;
}

async function hashPin(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return bytesToBase64(new Uint8Array(bits));
}

/** Compares without stopping at the first difference. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ------------------------------- the lock itself ------------------------------- */

let config = validConfig(read<LockConfig>(local, CONFIG_KEY));
let chatPin = validConfig(read<LockConfig>(local, CHAT_PIN_KEY));
const seen = read<number>(session, SEEN_KEY);
let locked = !!config && !(typeof seen === 'number' && Date.now() - seen < Math.max(RELOAD_GRACE, config.after * 1000));
let hiddenAt: number | undefined;
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

/**
 * The worker's copy of the keys is not encrypted, so it goes as soon as the lock is on. Also done
 * at every start: a copy left by an older version must not wait for the PIN.
 */
function dropWorkerKey() {
  if (!config || typeof indexedDB === 'undefined') return;
  void import('@/lib/push/store').then(({ forgetPushSecret }) => forgetPushSecret()).catch(() => undefined);
}
dropWorkerKey();

/**
 * Each time the vault opens (the lock was just turned on, or the PIN was right), encrypts what is
 * still saved in the clear: from before the lock, or before the app encrypted it.
 */
let sealedFor: string | undefined;
keyVault.subscribe(() => {
  const box = keyVault.box();
  if (box?.id === sealedFor) return;
  sealedFor = box?.id;
  if (!box) return;
  sealPrivateStore(box);
  void sealMessages(box);
});

function markSeen() {
  if (config && !locked) write(session, SEEN_KEY, Date.now());
}

export function subscribeLock(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const isLocked = () => locked;
export const lockConfig = () => config;
/** The PIN's settings, whether it opens the app or only locked chats. */
export const pinConfig = () => config ?? chatPin;

export function lockNow() {
  if (!config || locked) return;
  locked = true;
  closeChats();
  write(session, SEEN_KEY, undefined);
  changed();
}

function unlock() {
  locked = false;
  write(local, ATTEMPTS_KEY, undefined);
  markSeen();
  changed();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!config) return;
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      markSeen();
      // Locked before the system takes its picture for the app switcher.
      if (config.after === 0) lockNow();
    } else if (hiddenAt !== undefined && Date.now() - hiddenAt >= config.after * 1000) {
      lockNow();
    }
  });
  window.addEventListener('pagehide', markSeen);
  // Turned off, or changed, in another tab.
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== CONFIG_KEY && event.key !== CHAT_PIN_KEY) return;
    config = validConfig(read<LockConfig>(local, CONFIG_KEY));
    chatPin = validConfig(read<LockConfig>(local, CHAT_PIN_KEY));
    if (!config) locked = false;
    changed();
  });
}

/* ------------------------------------ PIN ------------------------------------ */

/** How long to wait before the next PIN is taken (ms, 0 = now), after too many wrong ones. */
export function pinWait(): number {
  const attempts = read<Attempts>(local, ATTEMPTS_KEY);
  return attempts ? Math.max(0, attempts.until - Date.now()) : 0;
}

/** True when `pin` is the lock's PIN, without unlocking (for changing settings). */
export async function checkPin(pin: string): Promise<boolean> {
  const saved = pinConfig()?.pin;
  if (!saved) return false;
  return same(await hashPin(pin, base64ToBytes(saved.salt), saved.iterations), saved.hash);
}

/** Like `checkPin`, and a wrong one counts toward a wait. */
export async function tryPin(pin: string): Promise<boolean> {
  if (pinWait() > 0) return false;
  if (await checkPin(pin)) {
    write(local, ATTEMPTS_KEY, undefined);
    return true;
  }
  const failures = (read<Attempts>(local, ATTEMPTS_KEY)?.failures ?? 0) + 1;
  const wait = failures < FREE_TRIES ? 0 : Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** (failures - FREE_TRIES));
  write(local, ATTEMPTS_KEY, { failures, until: Date.now() + wait } satisfies Attempts);
  changed();
  return false;
}

/** Opens the saved keys with the PIN, or encrypts them with it when the lock predates that. */
async function openKeys(pin: string): Promise<boolean> {
  if (!keyVault.isOn()) {
    try {
      await keyVault.turnOn(pin);
    } catch {
      // Not encrypted this time; the next PIN tries again.
    }
    return true;
  }
  return keyVault.openWithPin(pin);
}

/** Unlocks when the PIN is right. A wrong one counts toward a wait. */
export async function unlockWithPin(pin: string): Promise<boolean> {
  if (!config || !await tryPin(pin) || !await openKeys(pin)) return false;
  unlock();
  return true;
}

/* ------------------------------ face or fingerprint ------------------------------ */

/** Whether this device can check a face or fingerprint for the app. */
export async function biometricsAvailable(): Promise<boolean> {
  try {
    return typeof PublicKeyCredential !== 'undefined' && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** The passkey's PRF output, when the device gave one. */
function prfOutput(credential: PublicKeyCredential): Uint8Array<ArrayBuffer> | undefined {
  const first = credential.getClientExtensionResults().prf?.results?.first;
  if (!first) return undefined;
  const bytes = first instanceof ArrayBuffer ? new Uint8Array(first) : new Uint8Array(first.buffer, first.byteOffset, first.byteLength);
  return bytes.byteLength >= 32 ? new Uint8Array(bytes) : undefined;
}

/** Asks the passkey for a secret tied to the key vault, where the device supports it. */
function prfInput(): AuthenticationExtensionsClientInputs {
  const salt = keyVault.prfSalt();
  return salt ? { prf: { eval: { first: salt } } } : {};
}

/** Makes the passkey that stands for the face or fingerprint. Throws when the person cancels. */
async function createCredential(): Promise<{ id: string; prf?: Uint8Array<ArrayBuffer> }> {
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: { name: 'nostr.buzz' },
      user: { id: randomBytes(16), name: 'nostr.buzz app lock', displayName: 'nostr.buzz app lock' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      attestation: 'none',
      timeout: 60_000,
      extensions: prfInput(),
    },
  });
  if (!(credential instanceof PublicKeyCredential)) throw new Error('No credential');
  return { id: bytesToBase64(new Uint8Array(credential.rawId)), prf: prfOutput(credential) };
}

/** Asks the device for the face or fingerprint. `ok` only when it checked the person. */
async function verifyCredential(id: string): Promise<{ ok: boolean; prf?: Uint8Array<ArrayBuffer> }> {
  try {
    const credential = await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        allowCredentials: [{ type: 'public-key', id: base64ToBytes(id), transports: ['internal'] }],
        userVerification: 'required',
        timeout: 60_000,
        extensions: prfInput(),
      },
    });
    if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAssertionResponse)) return { ok: false };
    // The "user verified" flag: the device saw the face or finger, not just a tap.
    const flags = new Uint8Array(credential.response.authenticatorData)[32] ?? 0;
    const ok = (flags & 0x04) !== 0 && bytesToBase64(new Uint8Array(credential.rawId)) === id;
    return ok ? { ok, prf: prfOutput(credential) } : { ok: false };
  } catch {
    return { ok: false };
  }
}

let verifying = false;

/** Unlocks with the face or fingerprint, when it is on. False when cancelled or not matched. */
export async function unlockWithBiometrics(): Promise<boolean> {
  if (!config?.credential || verifying) return false;
  verifying = true;
  try {
    const { ok, prf } = await verifyCredential(config.credential);
    if (!ok) return false;
    if (keyVault.isSealed()) {
      // Sealed keys need the passkey's secret; without one, only the PIN opens them.
      if (!prf || !await keyVault.openWithPasskey(prf)) return false;
    } else if (prf && keyVault.isOn() && !keyVault.hasPasskey()) {
      await keyVault.addPasskey(prf).catch(() => undefined);
    }
  } finally {
    verifying = false;
  }
  unlock();
  return true;
}

/** Checks the face or fingerprint for locked chats: the app itself is already open. */
export async function checkBiometrics(): Promise<boolean> {
  const credential = pinConfig()?.credential;
  if (!credential || verifying) return false;
  verifying = true;
  try {
    return (await verifyCredential(credential)).ok;
  } finally {
    verifying = false;
  }
}

/* ---------------------------------- settings ---------------------------------- */

function saveChatPin(next: LockConfig | undefined) {
  chatPin = next;
  write(local, CHAT_PIN_KEY, next);
  changed();
}

function save(next: LockConfig | undefined) {
  config = next;
  write(local, CONFIG_KEY, next);
  // One PIN for both.
  if (next && chatPin) saveChatPin(undefined);
  if (!next) {
    locked = false;
    write(local, ATTEMPTS_KEY, undefined);
    write(session, SEEN_KEY, undefined);
  }
  markSeen();
  changed();
  dropWorkerKey();
}

/**
 * Turns the lock on, or changes the PIN. The app stays open. With `chatsOnly` the PIN is for
 * locked chats, unless the app lock is on and shares its own.
 */
export async function setPin(pin: string, digits: PinLength, chatsOnly = false): Promise<void> {
  const salt = randomBytes(16);
  const pinHash: PinHash = { salt: bytesToBase64(salt), hash: await hashPin(pin, salt, ITERATIONS), iterations: ITERATIONS };
  const next: LockConfig = { v: 1, after: config?.after ?? 60, credential: pinConfig()?.credential, pin: pinHash, digits };
  if (chatsOnly && !config) {
    saveChatPin(next);
    return;
  }
  save(next);
  if (keyVault.isOn()) await keyVault.changePin(pin);
  else await keyVault.turnOn(pin).catch(() => undefined);
}


export function setLockAfter(after: LockAfter) {
  if (config) save({ ...config, after });
}

/** Turns face or fingerprint unlock on (making its passkey) or off. Throws when cancelled. */
export async function setBiometrics(on: boolean): Promise<void> {
  if (!pinConfig()) return;
  const made = on ? await createCredential() : undefined;
  // A new passkey gives a new secret: the old one's wrap would never open the keys again.
  keyVault.removePasskey();
  if (made?.prf) await keyVault.addPasskey(made.prf).catch(() => undefined);
  if (config) save({ ...config, credential: made?.id });
  else if (chatPin) saveChatPin({ ...chatPin, credential: made?.id });
}

/** Takes a chat out of the locked ones. A PIN only they needed goes with the last one. */
export function unlockChat(owner: string, id: string) {
  setChatLocked(owner, id, false);
  if (!anyLockedChats()) saveChatPin(undefined);
}

/** Turns the lock off; everything saved here goes back to how it was before it. Locked chats keep the PIN. */
export async function turnOffLock(): Promise<void> {
  const kept = anyLockedChats() ? config : undefined;
  const box = keyVault.box();
  if (box) {
    await unsealMessages(box);
    unsealPrivateStore(box);
  }
  keyVault.turnOff();
  save(undefined);
  if (kept) saveChatPin(kept);
  // A message saved between the two.
  if (box) void unsealMessages(box);
}

/** Forgotten PIN, after logging out: what the lock protected is removed, never opened. */
export async function forgetLock(): Promise<void> {
  forgetPrivateStore();
  await forgetMessages();
  await forgetMovedFiles();
  keyVault.forget();
  forgetLockedChats();
  save(undefined);
  saveChatPin(undefined);
}

/** "30 seconds", "2 minutes", in the app's language. */
export function waitText(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  const [value, unit] = seconds < 60 ? [seconds, 'second'] : [Math.ceil(seconds / 60), 'minute'];
  return new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'long' }).format(value);
}
