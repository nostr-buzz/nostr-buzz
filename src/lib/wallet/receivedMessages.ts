import type { NostrSigner } from '@nostrify/nostrify';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { signedToken } from '@/lib/serverTime';

import { PUSH_SERVER } from '@/lib/push/client';
import type { WalletTx } from './types';

type ReceiptRow = Pick<WalletTx, 'id' | 'direction' | 'paymentHash' | 'sparkInvoice'>;
type SessionAccess = 'read' | 'outgoing';
type Session = { token: string; expiresAt: number };
type CachedSession = { promise: Promise<Session>; until: number };
const sessions = new WeakMap<NostrSigner, Map<string, CachedSession>>();
const hex64 = /^[a-f0-9]{64}$/i;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const encoder = new TextEncoder();
const sparkKey = /^0[23][a-f0-9]{64}$/;
export interface SharedOutgoingMessage {
  paymentHash: string;
  transferId?: string;
  message: string;
}

async function authorize(signer: NostrSigner, owner: string, spark: string, access: SessionAccess): Promise<Session> {
  const url = PUSH_SERVER + '/lnaddr/messages/session';
  // A captured signed NIP-98 template cannot be exchanged for a usable history credential.
  const secret = hex.encode(crypto.getRandomValues(new Uint8Array(32)));
  const payload = { owner, spark, ...(access === 'outgoing' && { access }), challenge: hex.encode(sha256(encoder.encode(secret))) };
  const authorization = await signedToken(url, 'POST', async template => {
    const event = await signer.signEvent(template);
    if (event.pubkey !== owner) throw new Error('The signing account changed.');
    return event;
  }, true, payload);
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit',
    headers: { 'Content-Type': 'application/json', Authorization: authorization },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error('Could not authorize wallet messages.');
  const session: Session = await response.json();
  if (typeof session.token !== 'string' || !Number.isSafeInteger(session.expiresAt) || session.expiresAt <= Date.now()) {
    throw new Error('Invalid wallet message session.');
  }
  return { ...session, token: session.token + '.' + secret };
}

function sessionFor(signer: NostrSigner, owner: string, spark: string, access: SessionAccess, rejectedToken?: string): Promise<Session> {
  let cache = sessions.get(signer);
  if (!cache) sessions.set(signer, cache = new Map());
  const key = owner + '/' + spark + '/' + access;
  const saved = cache.get(key);
  if (saved && saved.until > Date.now()) {
    if (!rejectedToken) return saved.promise;
    return saved.promise.then(session => {
      if (session.token !== rejectedToken) return session;
      if (cache.get(key) === saved) cache.delete(key);
      return sessionFor(signer, owner, spark, access);
    });
  }
  const entry = { promise: authorize(signer, owner, spark, access), until: Infinity };
  cache.set(key, entry);
  void entry.promise.then(
    session => { entry.until = session.expiresAt - 5000; },
    () => { entry.until = Date.now() + 60_000; }, // Background refresh must not immediately re-prompt after a denial.
  );
  return entry.promise;
}

async function messagePost(
  signer: NostrSigner, owner: string, spark: string, access: SessionAccess, payload: object, signal?: AbortSignal,
) {
  const path = access === 'read' ? '/lnaddr/messages' : '/lnaddr/messages/outgoing';
  const body = JSON.stringify(payload);
  const post = (session: Session) => {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(12_000);
    return fetch(PUSH_SERVER + path, {
      method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
      body, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  };
  signal?.throwIfAborted();
  const session = await sessionFor(signer, owner, spark, access);
  const response = await post(session);
  if (response.status !== 401) return response;
  signal?.throwIfAborted();
  return post(await sessionFor(signer, owner, spark, access, session.token));
}

/** Save only a message the sender explicitly chose to share with wallet-history readers. */
export async function saveSharedOutgoingMessage(
  signer: NostrSigner, owner: string, spark: string, { paymentHash, transferId, message }: SharedOutgoingMessage,
): Promise<void> {
  owner = owner.toLowerCase();
  spark = spark.toLowerCase();
  if (!PUSH_SERVER || !hex64.test(owner) || !sparkKey.test(spark)) throw new Error('Shared wallet messages are unavailable.');
  if (!hex64.test(paymentHash) || (transferId !== undefined && !uuid.test(transferId))) throw new Error('Invalid payment reference.');
  if (!message.trim() || encoder.encode(message).length > 4096) throw new Error('Shared messages must contain 1 to 4096 bytes of text.');
  const response = await messagePost(signer, owner, spark, 'outgoing', {
    paymentHash: paymentHash.toLowerCase(), transferId: transferId?.toLowerCase(), message,
  });
  if (response.status === 409) throw new Error('The earlier shared message was kept.');
  if (response.status === 429) {
    const detail: { code?: string } | null = await response.json().catch(() => null);
    if (detail?.code === 'DAILY_NOTE_LIMIT') throw new Error('Shared message was not saved. The daily limit for new shared messages was reached.');
    throw new Error('Too many requests. Try saving the shared message again shortly.');
  }
  if (!response.ok) throw new Error('Could not save the shared wallet message.');
  const result: { ok?: boolean } = await response.json();
  if (result.ok !== true) throw new Error('The server did not confirm the shared wallet message.');
}

/** Call only for the signed-in owner's built-in Spark wallet. Results are keyed by the original wallet row id. */
export async function lookupReceivedMessages(
  signer: NostrSigner, owner: string, spark: string, transactions: readonly ReceiptRow[], signal?: AbortSignal,
): Promise<Map<string, string>> {
  const messages = new Map<string, string>();
  owner = owner.toLowerCase();
  spark = spark.toLowerCase();
  if (!PUSH_SERVER || !hex64.test(owner) || !sparkKey.test(spark)) return messages;
  signal?.throwIfAborted();

  const refs = new Map<string, string[]>();
  for (const tx of transactions) {
    if (tx.direction !== 'incoming' && tx.direction !== 'outgoing') continue;
    const outgoing = tx.direction === 'outgoing';
    let kind: string, value: string;
    if (tx.paymentHash) {
      if (!hex64.test(tx.paymentHash)) continue;
      kind = outgoing ? 'outgoing-hash' : 'hash';
      value = tx.paymentHash;
    } else if (!outgoing && tx.sparkInvoice && /^(?:spark|sp)1[a-z0-9]{20,1024}$/i.test(tx.sparkInvoice)) {
      kind = 'invoice';
      value = tx.sparkInvoice;
    } else if (uuid.test(tx.id)) {
      kind = outgoing ? 'outgoing-transfer' : 'transfer';
      value = tx.id;
    } else continue;
    const ref = hex.encode(sha256(encoder.encode(['nostr.buzz/received/v1', owner, spark, kind, value.toLowerCase()].join('/'))));
    const ids = refs.get(ref);
    if (ids) ids.push(tx.id);
    else refs.set(ref, [tx.id]);
  }
  if (!refs.size) return messages;
  const keys = [...refs.keys()];
  for (let i = 0; i < keys.length; i += 96) {
    const batch = keys.slice(i, i + 96);
    const response = await messagePost(signer, owner, spark, 'read', { refs: batch }, signal);
    if (!response.ok) throw new Error('Could not read wallet messages.');
    const body: { messages: { ref: string; message: string }[] } = await response.json();
    for (const { ref, message } of body.messages) {
      if (typeof message !== 'string' || !batch.includes(ref)) continue;
      for (const id of refs.get(ref) ?? []) messages.set(id, message);
    }
  }
  return messages;
}
