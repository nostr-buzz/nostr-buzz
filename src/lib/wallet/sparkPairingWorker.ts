import { NRelay1, NSecSigner } from '@nostrify/nostrify';

import { NWC_RELAY } from '@/lib/wallet/sparkConnections';
import { snapshotTransactions } from '@/lib/wallet/sparkAccountSnapshot';
import { listNwcTransactions, lookupNwcInvoice, NwcMethodError } from '@/lib/wallet/sparkNwcMethods';
import { pairingLifetimeMs, type MobilePairing } from '@/lib/wallet/sparkMobilePairing';
import { readSparkRequest, signSparkReply } from '@/lib/wallet/sparkNwcEvents';

const sessions = new Map<string, AbortController>();

export function stopPairingSession(id: string) {
  sessions.get(id)?.abort();
}

/** Serve only authorized reads during the switch to the client app. */
export async function serveMobilePairing({ grant, signingKey, info, snapshot }: MobilePairing, port: MessagePort, isBackground: () => Promise<boolean>) {
  stopPairingSession(grant.id);
  const controller = new AbortController();
  sessions.set(grant.id, controller);
  const expires = (snapshot?.asOf ?? Date.now()) + pairingLifetimeMs;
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
        port.postMessage({ expires, accountReads: !!snapshot });
      } else if (message[0] === 'EVENT') {
        const event = message[2];
        const request = await readSparkRequest(grant, signer, event).catch(() => undefined);
        if (!request || signal.aborted) continue;
        const { method, params } = request;
        if (!['get_info', 'get_budget', 'get_balance', 'list_transactions', 'lookup_invoice'].includes(method)) continue;
        if (method !== 'get_info' && method !== 'get_budget' && (!snapshot || !await isBackground())) continue;
        let result: Record<string, unknown> | null = null;
        let error: { code: string; message: string } | null = null;
        try {
          if (!params || typeof params !== 'object' || Array.isArray(params)) throw new NwcMethodError('OTHER', 'Invalid parameters.');
          if (method === 'get_info') result = info;
          else if (method === 'get_budget') result = {};
          else if (method === 'get_balance') {
            if (!snapshot?.balance) throw new NwcMethodError('INTERNAL', 'Open nostr.buzz and sync the balance again.');
            result = snapshot.balance;
          } else {
            if (!grant.allowHistory) throw new NwcMethodError('RESTRICTED', 'Transaction history is disabled for this connection.');
            if (!snapshot) continue;
            const read = method === 'lookup_invoice' ? lookupNwcInvoice : listNwcTransactions;
            result = await read({
              listLightningTransactions: async query => snapshotTransactions(snapshot, query),
            }, params as Record<string, unknown>, signal);
          }
        } catch (reason) {
          error = reason instanceof NwcMethodError ? { code: reason.code, message: reason.message }
            : { code: 'INTERNAL', message: 'Could not read synced wallet activity.' };
        }
        const response = await signSparkReply(grant, signer, event, request, result, error);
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
