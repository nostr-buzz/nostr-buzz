import type { NUser } from '@nostrify/react/login';
import { hex } from '@scure/base';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { getToken } from 'nostr-tools/nip98';
import { z } from 'zod';

import { PUSH_SERVER } from '@/lib/push/client';

const pubkey = z.string().regex(/^[a-f0-9]{64}$/);
const relay = z.url({ protocol: /^wss$/ }).pipe(z.string().refine(value => {
  const url = new URL(value);
  return !url.username && !url.password;
}));
const hubStatus = z.discriminatedUnion('state', [
  z.object({ state: z.literal('none') }),
  z.object({ state: z.literal('creating'), appPubkey: pubkey }),
  z.object({ state: z.literal('revoked'), appPubkey: pubkey }),
  z.object({ state: z.literal('active'), appPubkey: pubkey, walletPubkey: pubkey, relayUrls: z.array(relay).nonempty() }),
]).and(z.object({ channelCount: z.number().int().nonnegative().optional() }));

const storeName = 'pairings';
const storageError = () => new Error('Allow this site to store its private pairing key in this browser, then try again.');

/** One encrypted secret per service and Nostr account. Concurrent creators keep the first committed key. */
export async function savedAlbyPairing(owner: string, candidate?: string): Promise<string | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('nostr-buzz-alby', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(storeName);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(storageError());
  });
  try {
    return await new Promise<string | undefined>((resolve, reject) => {
      const tx = db.transaction(storeName, candidate ? 'readwrite' : 'readonly');
      const store = tx.objectStore(storeName);
      const key = [PUSH_SERVER, owner];
      const read = store.get(key);
      let result: string | undefined;
      read.onsuccess = () => {
        if (read.result !== undefined && typeof read.result !== 'string') {
          tx.abort();
          return;
        }
        result = read.result ?? candidate;
        if (read.result === undefined && candidate) store.add(candidate, key);
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(storageError());
    });
  } finally {
    db.close();
  }
}

async function request(user: NUser, action: 'status' | 'create', payload: Record<string, string>, signal: AbortSignal) {
  const url = `${PUSH_SERVER}/api/alby/${action}`;
  signal.throwIfAborted();
  const authorization = await getToken(url, 'POST', async template => {
    const event = await user.signer.signEvent(template);
    if (event.pubkey !== user.pubkey) throw new Error('Your signing account changed. Reopen the Hub with the original account.');
    return event;
  }, true, payload);
  signal.throwIfAborted();
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Authorization: authorization }, body: JSON.stringify(payload),
      signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
    });
  } catch {
    throw new Error('Could not reach the Hub service. Reopen your subwallet on this device to try again.');
  }
  const body: unknown = await response.json().catch(() => null);
  signal.throwIfAborted();
  if (!response.ok) {
    const detail = z.object({ error: z.string().min(1) }).safeParse(body);
    throw new Error(detail.success ? detail.data.error : `The Hub service returned HTTP ${response.status}. Try again later.`);
  }
  const status = hubStatus.safeParse(body);
  if (!status.success) throw new Error('The Hub returned incomplete pairing details. Try again later.');
  return status.data;
}

export async function openAlbySubwallet(
  user: NUser, allowCreate: boolean, signal: AbortSignal, onChannels: (count: number | undefined) => void,
): Promise<string | undefined> {
  if (!PUSH_SERVER) throw new Error('The nostr.buzz Hub service is disabled in this build.');
  let status = await request(user, 'status', {}, signal);
  onChannels(status.channelCount);
  if (status.state === 'revoked') throw new Error('The Hub owner revoked this subwallet. Contact the owner for help.');
  if (status.state === 'none' && !allowCreate) return;

  let sealed = await savedAlbyPairing(user.pubkey);
  if (!sealed && status.state !== 'none') {
    throw new Error('This account already has a subwallet. Reopen it in the browser where you created it, or use your saved Alby Go connection link.');
  }
  const encryption = user.signer.nip44;
  if (!encryption) throw new Error('Enable NIP-44 encryption in your Nostr signer to save and reopen your private pairing key.');
  if (!sealed) {
    signal.throwIfAborted();
    const candidate = await encryption.encrypt(user.pubkey, hex.encode(generateSecretKey()));
    sealed = await savedAlbyPairing(user.pubkey, candidate);
  }
  if (!sealed) throw storageError();
  signal.throwIfAborted();
  const secret = await encryption.decrypt(user.pubkey, sealed);
  const appPubkey = getPublicKey(hex.decode(secret));
  if (status.state !== 'none' && status.appPubkey !== appPubkey) {
    throw new Error('Your saved key does not match this subwallet. Use the original device or contact the Hub owner.');
  }
  if (status.state !== 'active') {
    status = await request(user, 'create', { appPubkey }, signal);
    if (status.channelCount !== undefined) onChannels(status.channelCount);
  }
  if (status.state !== 'active' || status.appPubkey !== appPubkey) {
    throw new Error('The Hub has not confirmed this pairing. Reopen it on this device to check again.');
  }
  signal.throwIfAborted();
  const params = new URLSearchParams();
  for (const url of status.relayUrls) params.append('relay', url);
  params.set('secret', secret);
  return `nostr+walletconnect://${status.walletPubkey}?${params}`;
}
