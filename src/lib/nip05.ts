import { t } from '@/lib/i18n';
import type { NostrSigner } from '@nostrify/nostrify';
import { signedToken } from '@/lib/serverTime';

import { PUSH_SERVER } from '@/lib/push/client';

/**
 * Free NIP-05 names on nostr.buzz (name@nostr.buzz), run by the nostr.buzz server.
 * Claiming and releasing are signed with the user's key (NIP-98), so only they can change their name.
 */
export const NIP05_DOMAIN = ((import.meta.env.VITE_NIP05_DOMAIN as string | undefined) || 'nostr.buzz').trim().toLowerCase();

export const nip05ServiceAvailable = (): boolean => !!PUSH_SERVER;

export const NIP05_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,29}$/;

export interface Nip05Check {
  available: boolean;
  reason?: string;
  pubkey?: string;
}

/** A stalled server must end in an error the user can retry, not an endless spinner. */
function deadline(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(8000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export async function checkNip05Name(name: string, signal?: AbortSignal): Promise<Nip05Check> {
  const response = await fetch(`${PUSH_SERVER}/nip05/check?name=${encodeURIComponent(name)}`, { signal: deadline(signal) });
  if (!response.ok) throw new Error(t("Couldn't check the name."));
  return (await response.json()) as Nip05Check;
}

export async function lookupNip05Name(pubkey: string, signal?: AbortSignal): Promise<string | null> {
  const response = await fetch(`${PUSH_SERVER}/nip05/lookup?pubkey=${pubkey}`, { signal: deadline(signal) });
  // The server answers 200 with a null name when there is none, so anything else is a failure.
  if (!response.ok) throw new Error(t('Could not check your name.'));
  const body = (await response.json()) as { name?: unknown };
  return typeof body.name === 'string' ? body.name : null;
}

export async function signedPost<T>(path: string, payload: Record<string, unknown>, signer: NostrSigner): Promise<T> {
  const url = `${PUSH_SERVER}${path}`;
  const authorization = await signedToken(url, 'POST', (template) => signer.signEvent(template), true, payload);
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: authorization },
    body: JSON.stringify(payload),
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(body.error || 'Something went wrong. Try again.');
  return body as T;
}

export function claimNip05Name(signer: NostrSigner, name: string): Promise<{ name: string; nip05: string }> {
  return signedPost('/nip05/register', { name }, signer);
}

export function releaseNip05Name(signer: NostrSigner): Promise<{ ok: boolean }> {
  return signedPost('/nip05/release', {}, signer);
}

export interface LightningAddressInfo {
  /** The key's name@NIP05_DOMAIN, if it has one. */
  name: string | null;
  /** name@NIP05_DOMAIN when it is also a Lightning address (linked to the built-in wallet). */
  address: string | null;
}

export async function lookupLightningAddress(pubkey: string, signal?: AbortSignal, service = PUSH_SERVER): Promise<LightningAddressInfo> {
  const response = await fetch(`${service}/lnaddr/lookup?pubkey=${pubkey}`, { signal: deadline(signal) });
  if (!response.ok) throw new Error(t('Could not check your Lightning address.'));
  const body = (await response.json()) as { name?: unknown; address?: unknown };
  if ((body.name !== null && typeof body.name !== 'string') || (body.address !== null && typeof body.address !== 'string')) {
    throw new Error(t('Could not check your Lightning address.'));
  }
  return { name: body.name, address: body.address };
}

/** Every address that pays this Spark wallet, whichever account linked it. `proof` is the wallet's signature of lightningLinkText. */
export async function lookupWalletAddresses(pubkey: string, spark: string, proof: string, signal?: AbortSignal): Promise<string[]> {
  const response = await fetch(`${PUSH_SERVER}/lnaddr/wallet`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey, spark, proof }), signal: deadline(signal),
  });
  if (!response.ok) throw new Error(t('Could not check your Lightning address.'));
  const body = (await response.json()) as { addresses?: unknown };
  return Array.isArray(body.addresses) ? body.addresses.filter((value): value is string => typeof value === 'string') : [];
}

/** The text a Spark wallet signs to show it agrees to be paid for this key's address. The server builds the same one. */
export function lightningLinkText(pubkey: string, spark: string): string {
  return `${NIP05_DOMAIN} Lightning address\nnostr:${pubkey}\nspark:${spark}`;
}

/**
 * Make the key's name@NIP05_DOMAIN pay this Spark wallet (its identity public key).
 * `proof` is the wallet's signature of lightningLinkText, so only its owner can link it.
 */
export function linkLightningAddress(signer: NostrSigner, spark: string, proof: string): Promise<{ name: string; address: string }> {
  return signedPost('/lnaddr/register', { spark, proof }, signer);
}

export function renameLightningAddress(signer: NostrSigner, previous: string, name: string, spark: string): Promise<{ address: string }> {
  return signedPost('/lnaddr/rename', { previous, name, spark }, signer);
}

export function unlinkLightningAddress(signer: NostrSigner): Promise<{ ok: boolean }> {
  return signedPost('/lnaddr/remove', {}, signer);
}

/**
 * Whether https://NIP05_DOMAIN/.well-known/nostr.json answers. Names given out before it does
 * wouldn't verify anywhere, so the app offers them only once it works.
 */
export async function nip05DomainReady(signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(`https://${NIP05_DOMAIN}/.well-known/nostr.json?name=_`, { signal });
    if (!response.ok) return false;
    const body = (await response.json()) as { names?: unknown };
    return !!body.names && typeof body.names === 'object';
  } catch {
    return false;
  }
}

/** Does `nip05` (name@domain) point to `pubkey`? The standard NIP-05 check. */
export async function verifyNip05(nip05: string, pubkey: string, signal?: AbortSignal): Promise<boolean> {
  const [rawName, domain] = nip05.trim().toLowerCase().split('@');
  const name = rawName || '_';
  // Only public domains: a profile must not make the app call into the reader's own network.
  if (!domain || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || /^[\d.]+$/.test(domain) || domain.endsWith('.local')) return false;
  if (PUSH_SERVER) return (await askServer(`${name}@${domain}`)) === pubkey;
  const response = await fetch(`https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(name)}`, { signal });
  if (!response.ok) return false;
  const body = (await response.json()) as { names?: Record<string, unknown> };
  return body.names?.[name] === pubkey;
}

/**
 * Names are checked by the nostr.buzz server, many in one request. Most sites do not let a web
 * page read their nostr.json: asked directly, each such name failed and left an error in the
 * console. Asking the server also keeps the reader's address from every site whose name is shown.
 */
/** The key a name@domain belongs to, as its site says. Null when unknown or when there is no server to ask. */
export function nip05Owner(address: string): Promise<string | null> {
  const identifier = address.trim().toLowerCase();
  return PUSH_SERVER && /^[a-z0-9._-]+@[a-z0-9.-]+$/.test(identifier) ? askServer(identifier) : Promise.resolve(null);
}

/** Everyone a site gives a Nostr address to, as far as it says. */
export async function peopleAtSite(domain: string, signal?: AbortSignal): Promise<string[]> {
  if (!PUSH_SERVER) return [];
  const response = await fetch(`${PUSH_SERVER}/nip05/people?domain=${encodeURIComponent(domain)}`, { credentials: 'omit', signal: deadline(signal) });
  if (!response.ok) throw new Error(t("Couldn't load. Try again."));
  const { people } = (await response.json()) as { people?: unknown };
  return Array.isArray(people) ? people.filter((key): key is string => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key)) : [];
}

const waiting = new Map<string, ((pubkey: string | null) => void)[]>();
let flushing: ReturnType<typeof setTimeout> | undefined;

function askServer(identifier: string): Promise<string | null> {
  return new Promise((resolve) => {
    const callbacks = waiting.get(identifier) ?? [];
    callbacks.push(resolve);
    waiting.set(identifier, callbacks);
    flushing ??= setTimeout(flushNames, 40);
  });
}

function flushNames() {
  flushing = undefined;
  const batch = [...waiting].slice(0, 50);
  for (const [identifier] of batch) waiting.delete(identifier);
  if (waiting.size) flushing = setTimeout(flushNames, 40);
  void (async () => {
    let pubkeys: Record<string, unknown> = {};
    try {
      const response = await fetch(`${PUSH_SERVER}/nip05/verify`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
        body: JSON.stringify({ names: batch.map(([identifier]) => identifier) }), signal: AbortSignal.timeout(8000),
      });
      const body = response.ok ? ((await response.json()) as { pubkeys?: unknown }) : undefined;
      if (body?.pubkeys && typeof body.pubkeys === 'object') pubkeys = body.pubkeys as Record<string, unknown>;
    } catch {
      // Not verified for now: the hook asks again later.
    }
    for (const [identifier, callbacks] of batch) {
      const value = pubkeys[identifier];
      for (const callback of callbacks) callback(typeof value === 'string' ? value : null);
    }
  })();
}
