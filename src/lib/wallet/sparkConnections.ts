import { NSecSigner } from '@nostrify/nostrify';
import { hex } from '@scure/base';
import { generateSecretKey, getPublicKey } from 'nostr-tools';

import { readStoredWallet } from '@/lib/wallet/storage';

export const NWC_RELAY = 'wss://relay.getalby.com/v1';
const publicKey = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();

export type PaymentMode = 'blocked' | 'ask' | 'automatic';

export interface SparkAccess {
  paymentMode: PaymentMode;
  allowHistory: boolean;
  /** Hosted grants may explicitly enable the hold operations supported by Spark. */
  allowHolds?: boolean;
}

export interface SparkConnection extends SparkAccess {
  id: string;
  client: string;
  name: string;
  /** NIP-01 replacement timestamp after a change to an existing connection. */
  infoUpdatedAt?: number;
}

export interface SparkConnectionIdentity {
  account: string;
  instance: string;
  key: CryptoKey;
}

export function supportsSparkConnections() {
  return !!(globalThis.crypto?.subtle && globalThis.navigator?.locks);
}

export async function sparkConnectionIdentity(account: string, instance: string, phrase: string): Promise<SparkConnectionIdentity> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(phrase), 'HKDF', false, ['deriveBits']);
  return { account, instance, key };
}

export function walletIsCurrent({ account, instance }: SparkConnectionIdentity) {
  const stored = readStoredWallet(account);
  return stored?.kind === 'spark' && stored.instance === instance;
}

export function grantPrefix(account: string, instance: string) {
  return `nostr-buzz:nwc:${account}:${instance}:app:`;
}

export function readGrant(identity: SparkConnectionIdentity, id: string): SparkConnection | undefined {
  const raw = localStorage.getItem(grantPrefix(identity.account, identity.instance) + id);
  if (!raw) return;
  try {
    const grant = JSON.parse(raw) as (Partial<SparkConnection> & { allowPayments?: boolean }) | null;
    if (grant?.id === id && publicKey.test(id) && typeof grant.client === 'string' && publicKey.test(grant.client) &&
      typeof grant.name === 'string') {
      let paymentMode = grant.paymentMode;
      // The old switch only ever authorized payments after individual approval.
      if (paymentMode === undefined && typeof grant.allowPayments === 'boolean') {
        paymentMode = grant.allowPayments ? 'ask' : 'blocked';
      }
      if (paymentMode !== 'blocked' && paymentMode !== 'ask' && paymentMode !== 'automatic') return;
      return {
        id, client: grant.client, name: grant.name, paymentMode,
        allowHistory: grant.allowHistory === true,
        infoUpdatedAt: Number.isSafeInteger(grant.infoUpdatedAt) ? grant.infoUpdatedAt : undefined,
      };
    }
  } catch { /* Ignore malformed local records. */ }
}

export function listGrants(identity: SparkConnectionIdentity): SparkConnection[] {
  if (!walletIsCurrent(identity)) return [];
  const prefix = grantPrefix(identity.account, identity.instance);
  return Object.keys(localStorage).filter(key => key.startsWith(prefix))
    .flatMap(key => readGrant(identity, key.slice(prefix.length)) ?? [])
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

// Only the public grant is stored. The client gets its own random secret once, and the
// separate service signer can only be reconstructed with this unlocked wallet.
export async function serviceSigningKey(identity: SparkConnectionIdentity, client: string) {
  const bits = await crypto.subtle.deriveBits({
    name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(client),
    info: encoder.encode(`nostr.buzz/NIP-47/service/v1/${identity.account}/${identity.instance}`),
  }, identity.key, 256);
  return new Uint8Array(bits);
}

export async function serviceSigner(identity: SparkConnectionIdentity, client: string) {
  return new NSecSigner(await serviceSigningKey(identity, client));
}

export async function newGrant(identity: SparkConnectionIdentity, name: string, access: SparkAccess) {
  name = name.trim();
  if (!name || name.length > 64) throw new Error('Enter an app name of up to 64 characters.');
  const secret = generateSecretKey();
  const client = getPublicKey(secret);
  const signer = await serviceSigner(identity, client);
  const id = await signer.getPublicKey();
  const grant: SparkConnection = { id, client, name, ...access };
  const params = new URLSearchParams({ relay: NWC_RELAY, secret: hex.encode(secret) });
  return { grant, signer, uri: `nostr+walletconnect://${id}?${params}` };
}

export function journalKey(id: string) {
  return 'nostr-buzz:nwc:receipts:' + id;
}

// An edit or revocation may come from another tab while the pairing page is frozen.
export function stopMobilePairing(id: string) {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.getRegistration().then(reg => reg?.active?.postMessage({ type: 'stop-spark-pairing', id })).catch(() => undefined);
  }
}

export function revokeGrant(account: string, instance: string, id: string) {
  localStorage.removeItem(grantPrefix(account, instance) + id);
  localStorage.removeItem(journalKey(id));
  stopMobilePairing(id);
}
