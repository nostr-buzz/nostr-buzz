import { t, tf } from '@/lib/i18n';
import type { NostrSigner } from '@nostrify/nostrify';
import { hex } from '@scure/base';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeed } from '@scure/bip39';
import { generateSecretKey, getPublicKey, nip44 } from 'nostr-tools';
import { signedToken } from '@/lib/serverTime';
import { z } from 'zod';

import { PUSH_SERVER } from '@/lib/push/client';
import { readStoredWallet } from '@/lib/wallet/storage';
import type { WalletBackend } from '@/lib/wallet/types';

const nostrKey = z.string().regex(/^[0-9a-f]{64}$/);
const readyGrant = z.object({
  id: nostrKey,
  relay: z.url({ protocol: /^wss$/ }).pipe(z.string().refine(value => {
    const url = new URL(value);
    return !url.username && !url.password;
  })),
});
const grant = z.object({
  id: nostrKey,
  client: nostrKey,
  name: z.string(),
  paymentMode: z.enum(['automatic', 'blocked']),
  allowHistory: z.boolean(),
  allowHolds: z.boolean().default(false),
});
export type HostedGrant = z.infer<typeof grant>;
export type HostedAccess = Pick<HostedGrant, 'name' | 'paymentMode' | 'allowHistory' | 'allowHolds'>;

export interface HostedSession {
  wallet: string;
  owner: string;
  signer: NostrSigner;
  signal: AbortSignal;
  checkCurrent(): void;
}

const pendingGrant = grant.omit({ id: true }).extend({
  escrow: z.string().min(1).optional(), id: nostrKey.optional(), revoking: z.boolean().optional(),
});
export type PendingHostedGrant = z.infer<typeof pendingGrant>;

function pendingPrefix(session: HostedSession) {
  return `nostr-buzz:hosted-pairing:v1:${endpoint('')}:${session.owner}:${session.wallet}:`;
}

export function pendingHostedGrants(session: HostedSession): PendingHostedGrant[] {
  const prefix = pendingPrefix(session);
  return Object.keys(localStorage).filter(key => key.startsWith(prefix)).map(key => {
    const row = pendingGrant.parse(JSON.parse(localStorage.getItem(key) ?? 'null'));
    if (key !== prefix + row.client) throw new Error(t('The saved pairing key does not match its request.'));
    return row;
  });
}

/** V1 plaintext consumed by the host. This extended key controls the whole Spark account. */
export interface HostedWalletCapsule { accountKey: string }

export async function deriveHostedCapsule(phrase: string, wallet: string): Promise<HostedWalletCapsule> {
  const seed = await mnemonicToSeed(phrase);
  let root: HDKey | undefined;
  let account: HDKey | undefined;
  let identity: HDKey | undefined;
  try {
    root = HDKey.fromMasterSeed(seed);
    account = root.derive("m/8797555'/1'");
    identity = account.deriveChild(0x80000000);
    if (!identity.publicKey || hex.encode(identity.publicKey) !== wallet) {
      throw new Error(t('The active Spark wallet changed. Reopen Connected apps.'));
    }
    return { accountKey: account.privateExtendedKey };
  } finally {
    identity?.wipePrivateData();
    account?.wipePrivateData();
    root?.wipePrivateData();
    seed.fill(0);
  }
}

function endpoint(path: string) {
  if (!PUSH_SERVER) throw new Error(t('Hosted connections are unavailable on this deployment.'));
  const url = new URL(PUSH_SERVER + '/wallet-host' + path, window.location.origin);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error(t('The wallet host requires a secure connection.'));
  }
  return url.href;
}

export class HostRequestError extends Error {
  /** `text` is the host's own wording, for telling its answers apart; `message` is what the user reads. */
  constructor(readonly status: number, message: string, readonly text = message) { super(message); }
}

async function hostRequest(session: HostedSession, path: string, payload?: Record<string, unknown>): Promise<unknown> {
  session.checkCurrent();
  const url = endpoint(path);
  const method = payload ? 'POST' : 'GET';
  const headers = new Headers();
  if (payload) {
    headers.set('Content-Type', 'application/json');
    const token = await signedToken(url, method, async template => {
      const event = await session.signer.signEvent(template);
      if (event.pubkey !== session.owner) throw new Error(t('The signing account changed. Reopen Connected apps.'));
      return event;
    }, true, payload);
    headers.set('Authorization', token);
  }
  session.checkCurrent();
  const response = await fetch(url, {
    method, headers, body: payload ? JSON.stringify(payload) : undefined,
    credentials: 'omit', cache: 'no-store', redirect: 'error',
    signal: AbortSignal.any([session.signal, AbortSignal.timeout(45_000)]),
  });
  if (!response.ok) {
    const detail = z.object({ error: z.string().min(1) }).safeParse(await response.json().catch(() => null));
    throw new HostRequestError(response.status, detail.success ? t(detail.data.error) : tf('The wallet host returned HTTP {status}. Try again.', { status: response.status }),
      detail.success ? detail.data.error : undefined);
  }
  if (path === '/create' && response.status !== 200) throw new Error(t('The host has not confirmed readiness. Retry this pairing.'));
  const result: unknown = await response.json();
  session.checkCurrent();
  return result;
}

export async function listHostedConnections(session: HostedSession): Promise<HostedGrant[]> {
  const result = await hostRequest(session, '/list', { wallet: session.wallet });
  return z.object({ connections: z.array(grant) }).parse(result).connections;
}

export async function revokeHostedConnection(session: HostedSession, app: HostedGrant) {
  session.checkCurrent();
  const slot = pendingPrefix(session) + app.client;
  try {
    const saved = pendingGrant.safeParse(JSON.parse(localStorage.getItem(slot) ?? 'null'));
    localStorage.setItem(slot, JSON.stringify({ ...app, escrow: saved.data?.escrow, revoking: true }));
  } catch { /* The host can still revoke access if this browser's storage is unavailable. */ }
  const result = await hostRequest(session, '/revoke', { wallet: session.wallet, id: app.id });
  z.object({ ok: z.literal(true) }).parse(result);
  try { localStorage.removeItem(slot); } catch { /* A later retry can clean up the local receipt. */ }
}

function encryptCapsule(capsule: HostedWalletCapsule, transportPubkey: string) {
  const ephemeral = generateSecretKey();
  try {
    const key = nip44.v2.utils.getConversationKey(ephemeral, transportPubkey);
    try {
      return {
        transport: getPublicKey(ephemeral),
        ciphertext: nip44.v2.encrypt(JSON.stringify(capsule), key),
      };
    } finally {
      key.fill(0);
    }
  } finally {
    ephemeral.fill(0);
  }
}

const receivingStatus = z.object({ enabled: z.boolean(), online: z.boolean(), viaApps: z.boolean() });
export type HostedReceivingStatus = z.infer<typeof receivingStatus>;

export async function createReceivingSession(user: { pubkey: string; signer: NostrSigner }, backend: WalletBackend, signal: AbortSignal): Promise<HostedSession> {
  const owner = user.pubkey;
  const stored = readStoredWallet(owner);
  if (stored?.kind !== 'spark' || backend.kind !== 'spark' || !backend.getInfo) {
    throw new Error(t('Open your Spark wallet to manage offline receiving.'));
  }
  const checkCurrent = () => {
    signal.throwIfAborted();
    if (readStoredWallet(owner)?.instance !== stored.instance) throw new Error(t('The wallet changed. Reopen your Spark wallet.'));
  };
  checkCurrent();
  const { pubkey: wallet } = await backend.getInfo();
  checkCurrent();
  if (!/^(02|03)[0-9a-f]{64}$/.test(wallet)) throw new Error(t('Could not verify the active Spark wallet.'));
  return { wallet, owner, signer: user.signer, signal, checkCurrent };
}

export async function getHostedReceiving(session: HostedSession): Promise<HostedReceivingStatus> {
  return receivingStatus.parse(await hostRequest(session, '/receiving/status', { wallet: session.wallet }));
}

export async function enableHostedReceiving(session: HostedSession, consent: boolean, recoveryPhrase: () => Promise<string>): Promise<HostedReceivingStatus> {
  if (!consent) throw new Error(t('Confirm server custody to enable offline receiving.'));
  const config = z.object({ transportPubkey: nostrKey }).parse(await hostRequest(session, '/config'));
  session.checkCurrent();
  const capsule = await deriveHostedCapsule(await recoveryPhrase(), session.wallet);
  session.checkCurrent();
  return receivingStatus.parse(await hostRequest(session, '/receiving/enable', {
    wallet: session.wallet, ...encryptCapsule(capsule, config.transportPubkey), consent: 'host-spending-v1',
  }));
}

export async function disableHostedReceiving(session: HostedSession): Promise<HostedReceivingStatus> {
  // The host accepts each signed change once. Two changes in the same second would otherwise be
  // signed identically, and the second refused as a replay: `once` keeps them apart.
  return receivingStatus.parse(await hostRequest(session, '/receiving/disable', { wallet: session.wallet, once: crypto.randomUUID() }));
}

export async function createHostedConnection(
  session: HostedSession, access: HostedAccess, consent: boolean, recoveryPhrase: () => Promise<string>, retryClient?: string,
) {
  if (!consent) throw new Error(t('Confirm server custody before creating a hosted connection.'));
  const name = access.name.trim();
  if (!name || name.length > 64) throw new Error(t('Enter an app name of up to 64 characters.'));
  const nip44 = session.signer.nip44;
  if (!nip44) throw new Error(t('Enable NIP-44 in your Nostr signer so this device can save your private pairing key.'));
  if (!navigator.locks) throw new Error(t('Open nostr.buzz in an up-to-date browser to save and retry hosted pairings safely.'));
  const prefix = pendingPrefix(session);
  return navigator.locks.request(prefix, { signal: session.signal }, async () => {
    session.checkCurrent();
    const rows = pendingHostedGrants(session);
    let row = retryClient ? rows.find(item => item.client === retryClient) : undefined;
    if (retryClient && !row) throw new Error(t('This pairing was already finished or revoked. Refresh hosted apps.'));
    if (row?.revoking) throw new Error(t('Revocation is pending. Retry revocation to confirm it.'));
    if (!retryClient && rows.some(item => item.name === name)) {
      throw new Error(t('This browser already has a pairing with that name. Open the saved pairing or choose another app name.'));
    }
    const config = z.object({ transportPubkey: nostrKey }).parse(await hostRequest(session, '/config'));
    // Bind the encrypted secret to the originally authorized wallet, name and permissions.
    const settings = row ?? { ...access, name };
    // Preserve the original binding for older grants, which have no hold permission.
    const binding = JSON.stringify([prefix, settings.name, settings.paymentMode, settings.allowHistory, ...(settings.allowHolds ? ['holds'] : [])]);
    if (!row) {
      const key = generateSecretKey();
      try {
        const escrow = await nip44.encrypt(session.owner, JSON.stringify({ binding, secret: hex.encode(key) }));
        row = { name, paymentMode: access.paymentMode, allowHistory: access.allowHistory, allowHolds: access.allowHolds, client: getPublicKey(key), escrow };
      } finally {
        key.fill(0);
      }
    }
    if (!row.escrow) throw new Error(t('This browser does not have the private pairing key.'));
    const plain = z.object({ binding: z.literal(binding), secret: nostrKey }).parse(
      JSON.parse(await nip44.decrypt(session.owner, row.escrow)),
    );
    const key = hex.decode(plain.secret);
    try {
      if (getPublicKey(key) !== row.client) throw new Error(t('Could not verify your saved pairing key.'));
    } finally {
      key.fill(0);
    }
    session.checkCurrent();
    const capsule = await deriveHostedCapsule(await recoveryPhrase(), session.wallet);
    session.checkCurrent();
    const encrypted = encryptCapsule(capsule, config.transportPubkey);
    const slot = prefix + row.client;
    if (!retryClient) localStorage.setItem(slot, JSON.stringify(row));
    const stored = localStorage.getItem(slot);
    if (!stored || pendingGrant.parse(JSON.parse(stored)).revoking) throw new Error(t('This pairing changed. Refresh hosted apps.'));
    let result: unknown;
    try {
      result = await hostRequest(session, '/create', {
        wallet: session.wallet, name: row.name, client: row.client, ...encrypted,
        paymentMode: row.paymentMode, allowHistory: row.allowHistory, allowHolds: row.allowHolds, consent: 'host-spending-v1',
      });
    } catch (error) {
      // The host permanently fences revoked clients. Other conflicts and all transport failures remain retryable.
      if (error instanceof HostRequestError && error.status === 409 &&
        ['This connection was revoked. Create a new app key.', 'The connection was revoked.'].includes(error.text) &&
        localStorage.getItem(slot) === stored) localStorage.removeItem(slot);
      throw error;
    }
    const { id, relay } = readyGrant.parse(result);
    if ((row.id && row.id !== id) || localStorage.getItem(slot) !== stored) throw new Error(t('This pairing changed. Refresh hosted apps.'));
    localStorage.setItem(slot, JSON.stringify({ ...row, id }));
    const params = new URLSearchParams({ relay, secret: plain.secret });
    return { grant: { name: row.name, paymentMode: row.paymentMode, allowHistory: row.allowHistory, allowHolds: row.allowHolds, id, client: row.client },
      link: `nostr+walletconnect://${id}?${params}` };
  });
}
