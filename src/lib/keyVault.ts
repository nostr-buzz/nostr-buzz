/**
 * Keys on this device, encrypted while the app lock is on.
 *
 * The saved logins (which hold secret keys) are sealed with a random data key (AES-GCM). That
 * data key is kept only wrapped: by a key made from the PIN (PBKDF2), and, where the device can,
 * by one from the face or fingerprint passkey (WebAuthn PRF). Until one of them opens it, the
 * logins can't be read, so the app waits on the lock screen. A short PIN can still be guessed by
 * someone who copies the device's storage; it stops anyone reading the keys straight out of it.
 *
 * A second key, derived from the data key, seals the other private things on this device: saved
 * messages (dm/cache.ts), and group keys, drafts and the like (privateStore.ts).
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import type { NLoginStorage } from '@nostrify/react/login';

export const LOGIN_KEY = 'nostr:login';
const VAULT_KEY = 'nostr-buzz:key-vault';
const ITERATIONS = 300_000;
const PRF_INFO = 'nostr-buzz key vault prf';
const BOX_INFO = 'nostr-buzz key vault box';
const NONCE_LENGTH = 24;

interface Sealed {
  iv: string;
  data: string;
}

interface VaultConfig {
  v: 1;
  /** Ties sealed logins to this vault, so another tab's vault is never used by mistake. */
  id: string;
  salt: string;
  iterations: number;
  /** The data key, wrapped with the PIN's key. */
  pin: Sealed;
  /** Sent to the passkey for its PRF output. */
  prfSalt: string;
  /** The data key, wrapped with the passkey's key. */
  prf?: Sealed;
}

interface Envelope extends Sealed {
  nostrBuzzVault: 1;
  id: string;
}

const encode = (text: string) => new TextEncoder().encode(text);
const bytesToBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const base64ToBytes = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));

/** Seals and opens text at once (no promises), with a key kept only in memory. */
export interface VaultBox {
  /** The vault it belongs to. */
  id: string;
  /** `name` ties the text to its place: moved elsewhere, it does not open. */
  seal(name: string, text: string): Uint8Array<ArrayBuffer>;
  /** Throws when it was sealed by another vault, under another name, or changed. */
  open(name: string, sealed: Uint8Array): string;
}

function createBox(id: string, dataKey: Uint8Array): VaultBox {
  const key = hkdf(sha256, dataKey, undefined, encode(BOX_INFO), 32);
  const cipher = (nonce: Uint8Array, name: string) => xchacha20poly1305(key, nonce, encode(`${id}:${name}`));
  return {
    id,
    seal(name, text) {
      const nonce = randomBytes(NONCE_LENGTH);
      const data = cipher(nonce, name).encrypt(encode(text));
      const sealed = new Uint8Array(NONCE_LENGTH + data.length);
      sealed.set(nonce);
      sealed.set(data, NONCE_LENGTH);
      return sealed;
    },
    open: (name, sealed) => new TextDecoder().decode(cipher(sealed.subarray(0, NONCE_LENGTH), name).decrypt(sealed.subarray(NONCE_LENGTH))),
  };
}

export interface VaultBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function parse<T>(text: string | null): T | undefined {
  try {
    return text ? JSON.parse(text) as T : undefined;
  } catch {
    return undefined;
  }
}

function validConfig(value: VaultConfig | undefined): VaultConfig | undefined {
  return value?.v === 1 && typeof value.id === 'string' && typeof value.salt === 'string' && typeof value.prfSalt === 'string'
    && typeof value.pin?.iv === 'string' && typeof value.pin.data === 'string' && Number.isInteger(value.iterations)
    ? value : undefined;
}

function envelopeOf(text: string | null): Envelope | undefined {
  const value = parse<Envelope>(text);
  return value?.nostrBuzzVault === 1 && typeof value.id === 'string' && typeof value.iv === 'string' && typeof value.data === 'string'
    ? value : undefined;
}

async function aesKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function pinKey(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function prfKey(output: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', output, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: encode(PRF_INFO) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function seal(key: CryptoKey, plain: Uint8Array<ArrayBuffer>, context: string): Promise<Sealed> {
  const iv = randomBytes(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encode(context) }, key, plain);
  return { iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(data)) };
}

/** Throws when the key is wrong or the data was changed. */
async function open(key: CryptoKey, sealed: Sealed, context: string): Promise<Uint8Array<ArrayBuffer>> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(sealed.iv), additionalData: encode(context) }, key, base64ToBytes(sealed.data));
  return new Uint8Array(plain);
}

/** One vault over one storage. The app uses `keyVault`; tests make their own. */
export function createKeyVault(backend: VaultBackend) {
  let config = validConfig(parse<VaultConfig>(backend.getItem(VAULT_KEY)));
  /** The data key, only in memory and only once opened. */
  let dataKey: Uint8Array<ArrayBuffer> | undefined;
  let box: VaultBox | undefined;
  /** The logins as last saved by this tab, in the clear (memory only). */
  let lastPlain: string | undefined;
  let writes: Promise<void> = Promise.resolve();
  let opened: () => void = () => undefined;
  let whenOpen = new Promise<void>((resolve) => { opened = resolve; });
  const listeners = new Set<() => void>();
  let version = 0;

  const changed = () => {
    version++;
    for (const listener of listeners) listener();
  };

  const save = (next: VaultConfig | undefined) => {
    config = next;
    if (next) backend.setItem(VAULT_KEY, JSON.stringify(next));
    else backend.removeItem(VAULT_KEY);
    changed();
  };

  const setDataKey = (key: Uint8Array<ArrayBuffer> | undefined) => {
    dataKey = key;
    box = key && config ? createBox(config.id, key) : undefined;
    if (key) opened();
    else whenOpen = new Promise<void>((resolve) => { opened = resolve; });
    changed();
  };

  const sealLogins = async (plain: string, vault: VaultConfig, key: Uint8Array<ArrayBuffer>): Promise<string> => {
    const sealed = await seal(await aesKey(key), encode(plain), `logins:${vault.id}`);
    return JSON.stringify({ nostrBuzzVault: 1, id: vault.id, ...sealed } satisfies Envelope);
  };

  const storedPlain = (): string | undefined => {
    if (lastPlain !== undefined) return lastPlain;
    const raw = backend.getItem(LOGIN_KEY);
    return envelopeOf(raw) ? undefined : raw ?? undefined;
  };

  /** Opens with the data key: the logins are read at once, so turning it off can always put them back. */
  const openWith = async (key: Uint8Array<ArrayBuffer>, vault: VaultConfig) => {
    const envelope = envelopeOf(backend.getItem(LOGIN_KEY));
    if (envelope?.id === vault.id) {
      try {
        lastPlain = new TextDecoder().decode(await open(await aesKey(key), envelope, `logins:${vault.id}`));
      } catch {
        // The PIN was right but the saved logins were changed: they can't be read either way.
      }
    }
    setDataKey(key);
  };

  const wrapForPin = async (pin: string, key: Uint8Array<ArrayBuffer>, id: string) => {
    const salt = randomBytes(16);
    return { salt: bytesToBase64(salt), iterations: ITERATIONS, pin: await seal(await pinKey(pin, salt, ITERATIONS), key, `pin:${id}`) };
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    version: () => version,
    /** The keys here are kept encrypted. */
    isOn: () => !!config,
    /** Encrypted and not opened yet in this tab. */
    isSealed: () => !!config && !dataKey && !!envelopeOf(backend.getItem(LOGIN_KEY)),
    /** The face or fingerprint can open it on its own. */
    hasPasskey: () => !!config?.prf,
    prfSalt: () => (config ? base64ToBytes(config.prfSalt) : undefined),

    /** What opens the private things sealed here, once the vault is open. */
    box: () => box,
    /** How to write a private thing now: sealed, as it is (no lock), or not at all (locked in this tab). */
    writer(): VaultBox | 'plain' | 'closed' {
      // Read again: another tab may have turned the lock on or off a moment ago.
      const vault = validConfig(parse<VaultConfig>(backend.getItem(VAULT_KEY)));
      if (!vault) return 'plain';
      return box?.id === vault.id ? box : 'closed';
    },

    /** Encrypts the logins with a new data key wrapped by the PIN. Does nothing when already on. */
    async turnOn(pin: string): Promise<void> {
      if (config) return;
      const key = randomBytes(32);
      const id = bytesToBase64(randomBytes(12));
      const vault: VaultConfig = { v: 1, id, prfSalt: bytesToBase64(randomBytes(32)), ...await wrapForPin(pin, key, id) };
      const plain = storedPlain() ?? '[]';
      const envelope = await sealLogins(plain, vault, key);
      save(vault);
      lastPlain = plain;
      backend.setItem(LOGIN_KEY, envelope);
      setDataKey(key);
    },

    /** Puts the logins back in the clear, when opened; otherwise (a forgotten PIN) removes them. */
    turnOff(): void {
      if (!config) return;
      if (dataKey && lastPlain !== undefined) backend.setItem(LOGIN_KEY, lastPlain);
      else backend.removeItem(LOGIN_KEY);
      save(undefined);
      setDataKey(undefined);
    },

    /** Removes the encrypted logins and the vault: logging out of everything here. */
    forget(): void {
      backend.removeItem(LOGIN_KEY);
      lastPlain = undefined;
      save(undefined);
    },

    async openWithPin(pin: string): Promise<boolean> {
      if (!config) return false;
      if (dataKey) return true;
      try {
        const key = await pinKey(pin, base64ToBytes(config.salt), config.iterations);
        await openWith(await open(key, config.pin, `pin:${config.id}`), config);
        return true;
      } catch {
        return false;
      }
    },

    async openWithPasskey(output: Uint8Array<ArrayBuffer>): Promise<boolean> {
      if (!config?.prf) return false;
      if (dataKey) return true;
      try {
        await openWith(await open(await prfKey(output), config.prf, `prf:${config.id}`), config);
        return true;
      } catch {
        return false;
      }
    },

    /** A new PIN: the same data key, wrapped again. */
    async changePin(pin: string): Promise<void> {
      if (!config || !dataKey) return;
      save({ ...config, ...await wrapForPin(pin, dataKey, config.id) });
    },

    /** Lets the face or fingerprint open the vault, from its passkey's PRF output. */
    async addPasskey(output: Uint8Array<ArrayBuffer>): Promise<void> {
      if (!config || !dataKey) return;
      save({ ...config, prf: await seal(await prfKey(output), dataKey, `prf:${config.id}`) });
    },

    removePasskey(): void {
      if (config?.prf) save({ ...config, prf: undefined });
    },

    /** For NostrLoginProvider: waits for the lock screen when the logins are sealed. */
    storage: {
      async getItem(key: string): Promise<string | null> {
        const raw = backend.getItem(key);
        const envelope = key === LOGIN_KEY ? envelopeOf(raw) : undefined;
        if (!envelope) return raw;
        await whenOpen;
        if (!config || !dataKey || envelope.id !== config.id) throw new Error('Key vault mismatch');
        const plain = new TextDecoder().decode(await open(await aesKey(dataKey), envelope, `logins:${config.id}`));
        lastPlain = plain;
        return plain;
      },
      setItem(key: string, value: string): Promise<void> {
        if (key !== LOGIN_KEY) {
          backend.setItem(key, value);
          return Promise.resolve();
        }
        lastPlain = value;
        // In order, so an older write never lands last.
        writes = writes.then(async () => {
          const vault = validConfig(parse<VaultConfig>(backend.getItem(VAULT_KEY)));
          if (!vault) return backend.setItem(key, value);
          // Encrypted here but this tab can't seal: never write the keys in the clear.
          if (!dataKey || vault.id !== config?.id) return;
          backend.setItem(key, await sealLogins(value, vault, dataKey));
        }).catch(() => undefined);
        return writes;
      },
    } satisfies NLoginStorage,

    /** Another tab turned the vault on, off or changed it. */
    reload(): void {
      const next = validConfig(parse<VaultConfig>(backend.getItem(VAULT_KEY)));
      if (next?.id !== config?.id) setDataKey(undefined);
      config = next;
      changed();
    },
  };
}

export type KeyVault = ReturnType<typeof createKeyVault>;

const memory = new Map<string, string>();
const fallbackBackend: VaultBackend = {
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => { memory.set(key, value); },
  removeItem: (key) => { memory.delete(key); },
};

function browserBackend(): VaultBackend {
  try {
    return typeof localStorage === 'undefined' ? fallbackBackend : localStorage;
  } catch {
    return fallbackBackend;
  }
}

export const keyVault = createKeyVault(browserBackend());

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === VAULT_KEY) keyVault.reload();
  });
}
