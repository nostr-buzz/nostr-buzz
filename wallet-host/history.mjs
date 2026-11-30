import { createHash, randomUUID } from 'node:crypto';
import { finalizeEvent, getPublicKey } from 'nostr-tools';
import { authorizeHistoryRequest, createHostedSigner } from '../dist-wallet-host/index.mjs';

const hex = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const invoice = /^(?:spark|sp)1[ac-hj-np-z02-9]{20,1024}$/;
const patterns = new Map([['hash', hex], ['outgoing-hash', hex], ['transfer', uuid], ['outgoing-transfer', uuid], ['invoice', invoice]]);
const digest = text => createHash('sha256').update(text).digest('hex');

function endpoint(value) {
  const url = new URL(value);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) || url.username || url.password ||
      url.search || url.hash || url.pathname.endsWith('/') || url.href !== value) throw new Error('Invalid HOST_HISTORY_URL.');
  return url.href;
}

/** Only the parent opens this client. Both destinations and the signing key are fixed at startup. */
export function historyClient(key, configuredUrl = 'https://push.nostr.buzz/lnaddr/messages/host') {
  const url = endpoint(configuredUrl);
  async function post(destination, payload, signal) {
    signal.throwIfAborted();
    const body = JSON.stringify(payload);
    const signed = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: '',
      tags: [['u', destination], ['method', 'POST'], ['payload', digest(body)], ['nonce', randomUUID()]] }, key);
    const response = await fetch(destination, { method: 'POST', body, redirect: 'error', signal,
      headers: { 'content-type': 'application/json', authorization: 'Nostr ' + Buffer.from(JSON.stringify(signed)).toString('base64') } });
    if (!response.ok) { await response.body?.cancel(); throw new Error('Shared history unavailable.'); }
    return response;
  }
  return {
    historyReaderPubkey: getPublicKey(key),
    async lookupHistory({ owner, wallet: spark }, refs, signal) {
      if (!Array.isArray(refs) || !refs.length || refs.length > 96) return [];
      const requested = new Map();
      for (const ref of refs) {
        if (!ref || typeof ref.value !== 'string' || !patterns.get(ref.kind)?.test(ref.value)) return [];
        requested.set(digest(['nostr.buzz/received/v1', owner, spark, ref.kind, ref.value].join('/')), { kind: ref.kind, value: ref.value });
      }
      const response = await post(url, { owner, spark, refs: [...requested.keys()] }, signal);
      const chunks = [];
      let size = 0;
      // A byte of note text can occupy six ASCII bytes as a JSON control escape.
      const maximum = 1024 + requested.size * (6 * 4096 + 256);
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > maximum) throw new Error('Shared history response too large.');
        chunks.push(chunk);
      }
      const { messages } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!Array.isArray(messages) || messages.length > requested.size) return [];
      return messages.flatMap(hit => {
        const ref = requested.get(hit?.ref);
        if (!ref || typeof hit.message !== 'string' || !hit.message.trim() || Buffer.byteLength(hit.message) > 4096) return [];
        const issued = (ref.kind === 'transfer' || ref.kind === 'invoice') && typeof hit.paymentHash === 'string' && hex.test(hit.paymentHash);
        return [{ ...ref, message: hit.message, ...(issued && { paymentHash: hit.paymentHash }) }];
      });
    },
    async saveOutgoing({ owner, wallet: spark }, note, signal) {
      const { paymentHash, transferId, message } = note;
      if (!hex.test(paymentHash) || (transferId !== undefined && (typeof transferId !== 'string' || !uuid.test(transferId))) ||
          typeof message !== 'string' || !message.trim() || Buffer.byteLength(message) > 4096) return;
      const response = await post(url + '/outgoing', { owner, spark, paymentHash, transferId, message }, signal);
      await response.body?.cancel();
    },
  };
}

/** Bind the signed client request to the current SQL grant before and after every asynchronous boundary. */
export function historyBridge(accounts, vault) {
  return async (wallet, ipc, current, revisionSignal) => {
    const writing = ipc.action === 'outgoing';
    if (!writing && ipc.action !== 'lookup') return [];
    const scope = () => {
      if (!current()) return;
      const row = accounts.grantScope(wallet, ipc.id);
      if (row && (writing ? row.paymentMode === 'automatic' : row.allowHistory)) return row;
    };
    const grant = scope();
    if (!grant || !ipc.event) return [];
    const key = vault.serviceKey(grant.owner, wallet, grant.client);
    const signer = createHostedSigner(key);
    let until;
    try { until = await authorizeHistoryRequest(grant, signer, ipc.event, writing ? ipc.note : undefined, ipc.index); }
    finally { key.fill(0); }
    const remaining = until * 1000 - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0 || !scope() || (writing && !ipc.note)) return [];
    const signal = AbortSignal.any([revisionSignal, AbortSignal.timeout(Math.min(remaining, 2000))]);
    if (writing) await vault.saveOutgoing(grant, ipc.note, signal);
    else {
      const hits = await vault.lookupHistory(grant, ipc.refs, signal);
      if (scope() && !signal.aborted) return hits;
    }
    return [];
  };
}
