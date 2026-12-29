/**
 * Signer apps on the same Android phone, such as Amber (NIP-55). The account's key stays in that app:
 * ours asks it to sign, encrypt and decrypt (android/, Signer.java). What the user chose to always
 * allow there is answered without a word; for the rest the signer app comes up and asks.
 */
import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';
import { getEventHash, nip19, verifyEvent } from 'nostr-tools';

import { askAndroid, inAndroidApp } from '@/lib/androidApp';
import { t } from '@/lib/i18n';

/** Which signer app holds which account: { pubkey: app }. */
const STORE = 'nostr-buzz:android-signers';
const HEX64 = /^[0-9a-f]{64}$/;

function holders(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Asked for once, at login, so everyday things don't bring the signer app up each time. */
const PERMISSIONS = JSON.stringify([
  ...['nip04_encrypt', 'nip04_decrypt', 'nip44_encrypt', 'nip44_decrypt'].map((type) => ({ type })),
  ...[1, 6, 7, 13, 16, 1111, 22242, 27235, 30078, 31234].map((kind) => ({ type: 'sign_event', kind })),
]);

/** Signed without the user doing anything: logging in to relays and servers, synced settings and synced drafts. */
const BACKGROUND = new Set([22242, 27235, 30078, 31234]);

type Method = 'get_public_key' | 'sign_event' | 'nip04_encrypt' | 'nip04_decrypt' | 'nip44_encrypt' | 'nip44_decrypt';

async function ask(type: Method, about: { payload?: string; pubkey?: string; user?: string; app?: string; permissions?: string; background?: boolean }) {
  const answer = await askAndroid({ do: 'signer', type, ...about });
  if (answer.rejected === true) throw new Error(t('The signer app did not allow it.'));
  if (typeof answer.result !== 'string' || !answer.result) throw new Error(t('The signer app gave no answer.'));
  return { result: answer.result, event: answer.event, app: answer.app };
}

/** Whether the phone has a signer app. Older versions of our app never answer, so nothing waits for this. */
export async function hasAndroidSigner(): Promise<boolean> {
  return inAndroidApp() && (await askAndroid({ do: 'signer-there' })).there === true;
}

/** The user picks an account in the signer app. Returns its public key. */
export async function connectAndroidSigner(): Promise<string> {
  const { result, app } = await ask('get_public_key', { permissions: PERMISSIONS });
  let pubkey = result;
  if (result.startsWith('npub1')) {
    const decoded = nip19.decode(result);
    if (decoded.type === 'npub') pubkey = decoded.data;
  }
  if (!HEX64.test(pubkey) || typeof app !== 'string' || !app) throw new Error(t('The signer app gave no answer.'));
  localStorage.setItem(STORE, JSON.stringify({ ...holders(), [pubkey]: app }));
  return pubkey;
}

/** Signs for one account through the app that holds its key. */
export function androidSigner(user: string): NostrSigner {
  const app = () => {
    const holder = holders()[user];
    if (typeof holder !== 'string') throw new Error(t('Log in with your signer app again.'));
    return holder;
  };
  const text = async (type: Method, pubkey: string, payload: string) => (await ask(type, { payload, pubkey, user, app: app(), background: type.endsWith('_decrypt') })).result;
  return {
    getPublicKey: () => Promise.resolve(user),
    async signEvent(template) {
      const { kind, content, tags, created_at } = template;
      const unsigned = { kind, content, tags, created_at, pubkey: user };
      const id = getEventHash(unsigned);
      const { result, event } = await ask('sign_event', { payload: JSON.stringify({ ...unsigned, id, sig: '' }), user, app: app(), background: BACKGROUND.has(kind) });
      // Only the signature is taken, so what goes out is what was asked for.
      const whole = typeof event === 'string' && event ? JSON.parse(event) as { sig?: unknown } : undefined;
      const signed: NostrEvent = { ...unsigned, id, sig: typeof whole?.sig === 'string' ? whole.sig : result };
      if (!verifyEvent({ ...signed })) throw new Error(t('The signer app signed something else.'));
      return signed;
    },
    nip04: { encrypt: (pubkey, value) => text('nip04_encrypt', pubkey, value), decrypt: (pubkey, value) => text('nip04_decrypt', pubkey, value) },
    nip44: { encrypt: (pubkey, value) => text('nip44_encrypt', pubkey, value), decrypt: (pubkey, value) => text('nip44_decrypt', pubkey, value) },
  };
}
