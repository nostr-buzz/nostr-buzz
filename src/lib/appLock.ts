/**
 * App lock: a PIN (and, where the device has it, the face or fingerprint) before the app shows.
 *
 * It keeps out someone holding your unlocked phone; it is not encryption. The PIN is never
 * stored, only a salted hash of it (PBKDF2), and the face or fingerprint is checked by the
 * device itself through a passkey made for this (WebAuthn, user verification required).
 *
 * The app locks when it starts, and when it comes back after being away longer than the
 * chosen time. A reload (an update, say) right after use does not lock it again.
 */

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
const seen = read<number>(session, SEEN_KEY);
let locked = !!config && !(typeof seen === 'number' && Date.now() - seen < Math.max(RELOAD_GRACE, config.after * 1000));
let hiddenAt: number | undefined;
let version = 0;
const listeners = new Set<() => void>();

function changed() {
  version++;
  for (const listener of listeners) listener();
}

function markSeen() {
  if (config && !locked) write(session, SEEN_KEY, Date.now());
}

export function subscribeLock(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Changes whenever the lock or its settings do, for `useSyncExternalStore`. */
export const lockVersion = () => version;
export const isLocked = () => locked;
export const lockConfig = () => config;

export function lockNow() {
  if (!config || locked) return;
  locked = true;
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
    if (event.key !== null && event.key !== CONFIG_KEY) return;
    config = validConfig(read<LockConfig>(local, CONFIG_KEY));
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
  if (!config) return false;
  const hash = await hashPin(pin, base64ToBytes(config.pin.salt), config.pin.iterations);
  return same(hash, config.pin.hash);
}

/** Unlocks when the PIN is right. A wrong one counts toward a wait. */
export async function unlockWithPin(pin: string): Promise<boolean> {
  if (!config || pinWait() > 0) return false;
  if (await checkPin(pin)) {
    unlock();
    return true;
  }
  const failures = (read<Attempts>(local, ATTEMPTS_KEY)?.failures ?? 0) + 1;
  const wait = failures < FREE_TRIES ? 0 : Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** (failures - FREE_TRIES));
  write(local, ATTEMPTS_KEY, { failures, until: Date.now() + wait } satisfies Attempts);
  changed();
  return false;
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

/** Makes the passkey that stands for the face or fingerprint. Throws when the person cancels. */
async function createCredential(): Promise<string> {
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: { name: 'nostr.buzz' },
      user: { id: randomBytes(16), name: 'nostr.buzz app lock', displayName: 'nostr.buzz app lock' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      attestation: 'none',
      timeout: 60_000,
    },
  });
  if (!(credential instanceof PublicKeyCredential)) throw new Error('No credential');
  return bytesToBase64(new Uint8Array(credential.rawId));
}

/** Asks the device for the face or fingerprint. True only when it checked the person. */
async function verifyCredential(id: string): Promise<boolean> {
  try {
    const credential = await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        allowCredentials: [{ type: 'public-key', id: base64ToBytes(id), transports: ['internal'] }],
        userVerification: 'required',
        timeout: 60_000,
      },
    });
    if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAssertionResponse)) return false;
    // The "user verified" flag: the device saw the face or finger, not just a tap.
    const flags = new Uint8Array(credential.response.authenticatorData)[32] ?? 0;
    return (flags & 0x04) !== 0 && bytesToBase64(new Uint8Array(credential.rawId)) === id;
  } catch {
    return false;
  }
}

let verifying = false;

/** Unlocks with the face or fingerprint, when it is on. False when cancelled or not matched. */
export async function unlockWithBiometrics(): Promise<boolean> {
  if (!config?.credential || verifying) return false;
  verifying = true;
  try {
    if (!await verifyCredential(config.credential)) return false;
  } finally {
    verifying = false;
  }
  unlock();
  return true;
}

/* ---------------------------------- settings ---------------------------------- */

function save(next: LockConfig | undefined) {
  config = next;
  write(local, CONFIG_KEY, next);
  if (!next) {
    locked = false;
    write(local, ATTEMPTS_KEY, undefined);
    write(session, SEEN_KEY, undefined);
  }
  markSeen();
  changed();
}

/** Turns the lock on, or changes the PIN. The app stays open. */
export async function setPin(pin: string, digits: PinLength): Promise<void> {
  const salt = randomBytes(16);
  const pinHash: PinHash = { salt: bytesToBase64(salt), hash: await hashPin(pin, salt, ITERATIONS), iterations: ITERATIONS };
  save({ v: 1, after: config?.after ?? 60, credential: config?.credential, pin: pinHash, digits });
}

export function setLockAfter(after: LockAfter) {
  if (config) save({ ...config, after });
}

/** Turns face or fingerprint unlock on (making its passkey) or off. Throws when cancelled. */
export async function setBiometrics(on: boolean): Promise<void> {
  if (!config) return;
  const credential = on ? await createCredential() : undefined;
  if (config) save({ ...config, credential });
}

export function turnOffLock() {
  save(undefined);
}
