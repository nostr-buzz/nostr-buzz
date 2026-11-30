import { NRelay1, type NostrEvent, type NSecSigner } from '@nostrify/nostrify';
import { verifyEvent } from 'nostr-tools';

import {
  journalKey, NWC_RELAY, readGrant, serviceSigner, type PaymentMode, type SparkConnection, type SparkConnectionIdentity, walletIsCurrent,
} from '@/lib/wallet/sparkConnections';
import { NwcMethodError, runSparkNwcMethod, sparkNwcMethods } from '@/lib/wallet/sparkNwcMethods';
import type { WalletBackend } from '@/lib/wallet/types';

const now = () => Math.floor(Date.now() / 1000);
const lifetime = 120;

export type ApproveSparkPayment = (details: {
  id: string; app: string; invoice: string; sats: number; feeSats: number;
}, signal: AbortSignal) => Promise<void>;

export async function announceConnection(signer: NSecSigner, grant: SparkConnection, signal: AbortSignal) {
  const relay = new NRelay1(NWC_RELAY);
  try {
    const info = await signer.signEvent({
      kind: 13194, created_at: grant.infoUpdatedAt ?? now(),
      tags: [['encryption', 'nip44_v2 nip04'], ...(grant.allowHistory ? [['extensions', '05']] : [])],
      content: sparkNwcMethods(grant).join(' '),
    });
    await relay.event(info, { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
  } finally {
    await relay.close();
  }
}

/** Retry an edited grant after a relay outage, including when its wallet next opens. */
export async function refreshSparkConnectionInfo(identity: SparkConnectionIdentity, id: string, updatedAt: number, signal: AbortSignal) {
  const grant = readGrant(identity, id);
  if (!grant) return;
  const signer = await serviceSigner(identity, grant.client);
  if (await signer.getPublicKey() !== id) return;
  while (!signal.aborted && walletIsCurrent(identity) && readGrant(identity, id)?.infoUpdatedAt === updatedAt) {
    try {
      await announceConnection(signer, grant, signal);
      return;
    } catch (reason) {
      if (signal.aborted || (reason instanceof Error && reason.message.startsWith('duplicate:'))) return;
      await new Promise<void>(resolve => setTimeout(resolve, 10000));
    }
  }
}

interface Receipt {
  request: string;
  until: number;
  response?: NostrEvent;
}

interface Service {
  grant: SparkConnection;
  signer: NSecSigner;
  wallet: WalletBackend;
  active(requireHistory?: boolean, paymentMode?: PaymentMode): boolean;
  approve: ApproveSparkPayment;
  signal: AbortSignal;
}

/** Called serially by the one tab holding the connection lock. Only ciphertext is journaled. */
export async function respondToSparkRequest(service: Service, event: NostrEvent): Promise<NostrEvent | undefined> {
  const { grant, signer, wallet, signal } = service;
  const recipients = event.tags.filter(([tag]) => tag === 'p');
  const expiration = event.tags.find(([tag]) => tag === 'expiration');
  const until = Math.min(event.created_at + lifetime, expiration ? Number(expiration[1]) : Infinity);
  const active = (requireHistory = false) => !signal.aborted && service.active(requireHistory);
  if (event.kind !== 23194 || event.pubkey !== grant.client || recipients.length !== 1 || recipients[0][1] !== grant.id ||
      event.content.length > 100_000 || !Number.isSafeInteger(until) || until <= now() ||
      event.created_at > now() + 30 || !active() || !verifyEvent(event)) return;

  const scheme = event.tags.find(([tag]) => tag === 'encryption')?.[1] ?? 'nip04';
  if (scheme !== 'nip44_v2' && scheme !== 'nip04') return;
  const cipher = scheme === 'nip04' ? signer.nip04 : signer.nip44;
  const request: unknown = JSON.parse(await cipher.decrypt(grant.client, event.content));
  if (!request || typeof request !== 'object' || !('method' in request) || typeof request.method !== 'string') return;
  const method = request.method;
  const requireHistory = method === 'list_transactions' && grant.allowHistory;
  const params = 'params' in request ? request.params : {};
  const mutating = method === 'pay_invoice' || method === 'make_invoice';
  const key = journalKey(grant.id);
  let receipts: Receipt[] = [];
  let reserved = false;
  let result: Record<string, unknown> | null = null;
  let error: { code: string; message: string } | null = null;
  try {
    if (!active(requireHistory) || until <= now()) return;
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw new NwcMethodError('OTHER', 'Invalid parameters.');
    if (mutating) {
      receipts = (JSON.parse(localStorage.getItem(key) ?? '[]') as Receipt[]).filter(receipt => receipt.until > now());
      const previous = receipts.find(receipt => receipt.request === event.id);
      if (previous?.response) return previous.response;
      if (previous) throw new NwcMethodError('INTERNAL', 'An earlier attempt was interrupted. Check wallet activity.');
      if (receipts.length >= 60) throw new NwcMethodError('RATE_LIMITED', 'Too many recent requests.');
      receipts.push({ request: event.id, until });
      localStorage.setItem(key, JSON.stringify(receipts));
      reserved = true;
    }
    const historySignal = requireHistory ? AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, (until - now()) * 1000))]) : undefined;
    result = await runSparkNwcMethod(wallet, method, params as Record<string, unknown>, grant, async (invoice, sats, feeSats) => {
      const remaining = (until - now()) * 1000;
      const checkPaymentAccess = () => {
        if (signal.aborted || until <= now() || !service.active(false, grant.paymentMode)) {
          throw new NwcMethodError('RESTRICTED', 'The payment request expired or its access changed.');
        }
      };
      checkPaymentAccess();
      if (grant.paymentMode === 'ask') {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(remaining)]);
        await service.approve({ id: grant.id, app: grant.name, invoice, sats, feeSats }, deadline);
        checkPaymentAccess();
      }
    }, historySignal);
  } catch (reason) {
    error = reason instanceof NwcMethodError ? { code: reason.code, message: reason.message }
      : { code: 'INTERNAL', message: 'The wallet could not complete the request.' };
  }
  if (!active(requireHistory)) return;
  const content = await cipher.encrypt(grant.client, JSON.stringify({ result_type: method, result, error }));
  const response = await signer.signEvent({
    kind: 23195, created_at: now(), content,
    tags: [['p', grant.client], ['e', event.id], ['encryption', scheme]],
  });
  if (!active(requireHistory)) return;
  if (reserved) {
    receipts[receipts.length - 1].response = response;
    localStorage.setItem(key, JSON.stringify(receipts));
  }
  return response;
}

export async function serveSparkConnection(identity: SparkConnectionIdentity, id: string, wallet: WalletBackend,
  approve: ApproveSparkPayment, signal: AbortSignal) {
  const grant = readGrant(identity, id);
  if (!grant) return;
  const active = (requireHistory = false, paymentMode?: PaymentMode) => {
    const saved = readGrant(identity, id);
    return saved?.client === grant.client && (!requireHistory || saved.allowHistory) &&
      (paymentMode === undefined || saved.paymentMode === paymentMode) && walletIsCurrent(identity);
  };
  await navigator.locks.request('nostr-buzz:nwc:serve:' + grant.id, { signal }, async () => {
    const signer = await serviceSigner(identity, grant.client);
    if (await signer.getPublicKey() !== grant.id) return;
    while (!signal.aborted && active()) {
      const relay = new NRelay1(NWC_RELAY);
      try {
        const filter = { kinds: [23194], authors: [grant.client], '#p': [grant.id], since: now() - lifetime };
        for await (const message of relay.req([filter], { signal })) {
          if (message[0] === 'CLOSED' || !active()) break;
          if (message[0] !== 'EVENT') continue;
          const currentGrant = readGrant(identity, id);
          if (!currentGrant) break;
          const response = await respondToSparkRequest({ grant: currentGrant, signer, wallet, active, approve, signal }, message[2]).catch(() => undefined);
          if (response && active() && !signal.aborted) {
            await relay.event(response, { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) }).catch(() => undefined);
          }
        }
      } catch {
        // A transport failure can end the iterator. Open a fresh subscription below.
      } finally {
        await relay.close();
      }
      if (!signal.aborted && active()) await new Promise<void>(resolve => setTimeout(resolve, 2000));
    }
  });
}
