import type { NostrEvent, NSecSigner } from '@nostrify/nostrify';
import { verifyEvent } from 'nostr-tools';

import type { SparkConnection } from '@/lib/wallet/sparkConnections';

const now = () => Math.floor(Date.now() / 1000);
export const requestLifetime = 120;

export async function readSparkRequest(grant: SparkConnection, signer: NSecSigner, event: NostrEvent) {
  const recipients = event.tags.filter(([tag]) => tag === 'p');
  const expiration = event.tags.find(([tag]) => tag === 'expiration');
  const until = Math.min(event.created_at + requestLifetime, expiration ? Number(expiration[1]) : Infinity);
  if (event.kind !== 23194 || event.pubkey !== grant.client || recipients.length !== 1 || recipients[0][1] !== grant.id ||
      event.content.length > 100_000 || !Number.isSafeInteger(until) || until <= now() ||
      event.created_at > now() + 30 || !verifyEvent(event)) return;

  const scheme = event.tags.find(([tag]) => tag === 'encryption')?.[1] ?? 'nip04';
  if (scheme !== 'nip44_v2' && scheme !== 'nip04') return;
  const cipher = scheme === 'nip04' ? signer.nip04 : signer.nip44;
  const request: unknown = JSON.parse(await cipher.decrypt(grant.client, event.content));
  if (!request || typeof request !== 'object' || !('method' in request) || typeof request.method !== 'string') return;
  const method = request.method;
  const params = 'params' in request ? request.params : {};
  return { method, params, until, scheme, cipher };
}

export async function signSparkReply(grant: SparkConnection, signer: NSecSigner, event: NostrEvent,
  request: NonNullable<Awaited<ReturnType<typeof readSparkRequest>>>, result: Record<string, unknown> | null,
  error: { code: string; message: string } | null, itemId?: string) {
  const { scheme, cipher, method } = request;
  const content = await cipher.encrypt(grant.client, JSON.stringify({ result_type: method, result, error }));
  return signer.signEvent({
    kind: 23195, created_at: now(), content,
    tags: [['p', grant.client], ['e', event.id], ['encryption', scheme], ...(itemId === undefined ? [] : [['d', itemId]])],
  });
}
