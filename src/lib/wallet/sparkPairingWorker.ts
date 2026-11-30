import { NRelay1, NSecSigner } from '@nostrify/nostrify';

import { NWC_RELAY } from '@/lib/wallet/sparkConnections';
import { pairingLifetimeMs, type MobilePairing } from '@/lib/wallet/sparkMobilePairing';
import { readSparkRequest, signSparkReply } from '@/lib/wallet/sparkNwcEvents';

const sessions = new Map<string, AbortController>();

export function stopPairingSession(id: string) {
  sessions.get(id)?.abort();
}

/** Keep only the short get_info handshake on-device while the wallet page is suspended. */
export async function serveMobilePairing({ grant, signingKey, info }: MobilePairing, port: MessagePort) {
  stopPairingSession(grant.id);
  const controller = new AbortController();
  sessions.set(grant.id, controller);
  const expires = Date.now() + pairingLifetimeMs;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(pairingLifetimeMs)]);
  port.onmessage = () => controller.abort();
  const signer = new NSecSigner(signingKey);
  signingKey.fill(0);
  const relay = new NRelay1(NWC_RELAY);
  let ready = false;
  try {
    if (await signer.getPublicKey() !== grant.id) return;
    for await (const message of relay.req([{ kinds: [23194], authors: [grant.client], '#p': [grant.id], limit: 0 }], { signal })) {
      if (Date.now() >= expires) break;
      if (message[0] === 'EOSE') {
        ready = true;
        port.postMessage({ expires });
      } else if (message[0] === 'EVENT') {
        const event = message[2];
        const request = await readSparkRequest(grant, signer, event).catch(() => undefined);
        if (!request || request.method !== 'get_info' || !request.params || typeof request.params !== 'object' ||
            Array.isArray(request.params) || signal.aborted) continue;
        const response = await signSparkReply(grant, signer, event, request, info, null);
        if (!signal.aborted && Date.now() < expires && request.until > Date.now() / 1000) {
          await relay.event(response, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
        }
      }
    }
  } finally {
    if (sessions.get(grant.id) === controller) sessions.delete(grant.id);
    port.postMessage(ready ? 'ended' : 'unavailable');
    port.close();
    await relay.close();
  }
}
