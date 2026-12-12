import { t, tf } from '@/lib/i18n';
import { bech32 } from '@scure/base';
import { schnorr } from '@noble/curves/secp256k1.js';
import type { NostrEvent, NostrMetadata } from '@nostrify/nostrify';

import { NIP05_DOMAIN, NIP05_NAME_PATTERN } from '@/lib/nip05';
import { alreadyPaid, uncertainPayment } from '@/lib/wallet/paymentNotes';
import { PUSH_SERVER } from '@/lib/push/client';
import { decodeMainnetInvoice, invoicePaymentHash, invoiceSats, matchesDescriptionHash, readHistoryInvoice, verifiedPreimage } from '@/lib/wallet/bolt11';

/**
 * Zaps (NIP-57): Lightning payments that come with a signed note, so everyone can see who zapped.
 * The app asks the recipient's Lightning address (LNURL-pay) for an invoice, then pays it with a
 * browser wallet (WebLN) or hands it to a wallet app.
 */

export interface LnurlPay {
  payUrl: string;
  callback: string;
  /** Millisatoshis. */
  minSendable: number;
  maxSendable: number;
  commentAllowed: number;
  allowsNostr: boolean;
  /** BIP-340 key authorized by this LNURL-pay service to issue NIP-57 receipts. */
  nostrPubkey?: string;
}

interface WebLN {
  enable(): Promise<void>;
  sendPayment(invoice: string): Promise<{ preimage: string }>;
}

declare global {
  interface Window {
    webln?: WebLN;
  }
}

/** Only public https hosts: a profile must not make the app call into the user's own network. */
export function isPublicHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.localhost') || host.endsWith('.internal')) return false;
    // No IP literals (IPv4 or IPv6) and no single-label names.
    if (/^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[') || !host.includes('.')) return false;
    return true;
  } catch {
    return false;
  }
}

/** A profile LNURL must have a valid checksum, prefix, padding and UTF-8 URL. */
function decodeLnurl(value: string): string | undefined {
  const data = bech32.decodeUnsafe(value.trim().replace(/^lightning:/i, ''), false);
  if (data?.prefix !== 'lnurl') return;
  const bytes = bech32.fromWordsUnsafe(data.words);
  if (!bytes) return;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** The LNURL-pay address of a profile (lud16 `name@domain`, or an older lud06 LNURL). */
export function lnurlOf(metadata: NostrMetadata | undefined): string | undefined {
  const address = typeof metadata?.lud16 === 'string' ? metadata.lud16.trim() : '';
  const match = /^([\w.+-]+)@([\p{L}\p{N}.-]+(?::\d+)?)$/u.exec(address);
  if (match && match[1] !== '.' && match[1] !== '..') {
    const url = `https://${match[2]}/.well-known/lnurlp/${encodeURIComponent(match[1])}`;
    if (isPublicHttpsUrl(url)) return url;
  }
  const lud06 = typeof metadata?.lud06 === 'string' ? decodeLnurl(metadata.lud06) : undefined;
  return lud06 && isPublicHttpsUrl(lud06) ? lud06 : undefined;
}

export const canZap = (metadata: NostrMetadata | undefined): boolean => lnurlOf(metadata) !== undefined;

function receiptIssuer(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/i.test(value)) return;
  try {
    schnorr.utils.lift_x(BigInt('0x' + value));
    return value.toLowerCase();
  } catch {
    return undefined;
  }
}

export async function fetchLnurlPay(url: string, signal?: AbortSignal): Promise<LnurlPay> {
  let response = await fetch(url, { signal });
  // A newly linked name can be active before GitHub Pages publishes its descriptor.
  if (response.status === 404 && PUSH_SERVER) {
    const prefix = `https://${NIP05_DOMAIN}/.well-known/lnurlp/`;
    const address = new URL(url).href;
    const name = address.startsWith(prefix) ? address.slice(prefix.length).toLowerCase() : '';
    if (NIP05_NAME_PATTERN.test(name)) {
      response = await fetch(`${PUSH_SERVER}/.well-known/lnurlp/${name}`, { signal });
      if (response.status === 404) throw new Error(t('This Lightning address is not linked to a wallet.'));
    }
  }
  if (!response.ok) throw new Error(t("Couldn't reach their Lightning wallet."));
  const body = (await response.json()) as Partial<LnurlPay> & { tag?: string; status?: string; reason?: string };
  if (body?.status === 'ERROR') throw new Error(body.reason || 'Their wallet returned an error.');
  if (body?.tag !== 'payRequest' || typeof body.callback !== 'string' || !isPublicHttpsUrl(body.callback)) {
    throw new Error(t("Their Lightning address doesn't accept payments."));
  }
  const minSendable = Number(body.minSendable ?? 1000);
  const maxSendable = Number(body.maxSendable ?? 100_000_000_000);
  if (!Number.isSafeInteger(minSendable) || !Number.isSafeInteger(maxSendable) || minSendable < 0 || maxSendable <= 0 || maxSendable < minSendable) {
    throw new Error(t("Their Lightning address doesn't accept payments."));
  }
  const nostrPubkey = body.allowsNostr === true ? receiptIssuer(body.nostrPubkey) : undefined;
  return {
    payUrl: url,
    callback: body.callback,
    minSendable, maxSendable,
    commentAllowed: typeof body.commentAllowed === 'number' && Number.isSafeInteger(body.commentAllowed) && body.commentAllowed > 0
      ? body.commentAllowed : 0,
    allowsNostr: !!nostrPubkey, nostrPubkey,
  };
}

/** An address served by this app promises a per-payment Spark route to its built-in wallet. */
export function isLocalWalletAddress(addressUrl: string | undefined) {
  if (!addressUrl) return false;
  const url = new URL(addressUrl);
  const match = /^\/\.well-known\/lnurlp\/([^/]+)$/.exec(url.pathname);
  return !!match && NIP05_NAME_PATTERN.test(match[1]) &&
    (url.origin === `https://${NIP05_DOMAIN}` || url.origin === PUSH_SERVER);
}

export function requireLocalSparkRoute(addressUrl: string | undefined, invoice: string) {
  if (!isLocalWalletAddress(addressUrl)) return;
  if (!readHistoryInvoice(invoice)?.sparkInvoice?.startsWith('spark1')) {
    throw new Error(t('This address did not return a direct Spark invoice. Request a new invoice to pay with zero fees.'));
  }
}

/** Ask the wallet for an invoice that carries the signed zap request. Returns a BOLT11 invoice. */
export async function fetchZapInvoice(pay: LnurlPay, zapRequest: NostrEvent | undefined, msats: number, comment?: string, signal?: AbortSignal): Promise<string> {
  if (!Number.isSafeInteger(msats) || msats <= 0 || msats < pay.minSendable || msats > pay.maxSendable) {
    throw new Error(tf('Choose between {min} and {max} sats.', { min: Math.ceil(pay.minSendable / 1000), max: Math.floor(pay.maxSendable / 1000) }));
  }
  const url = new URL(pay.callback);
  url.searchParams.set('amount', String(msats));
  const signedJson = zapRequest && JSON.stringify(zapRequest);
  if (signedJson !== undefined) {
    url.searchParams.set('nostr', signedJson);
    url.searchParams.set('lnurl', bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode(pay.payUrl)), false));
  } else if (comment && pay.commentAllowed > 0) {
    if (Array.from(comment).length > pay.commentAllowed) throw new Error(tf('This recipient accepts comments up to {n} characters. Shorten your note to continue.', { n: pay.commentAllowed }));
    url.searchParams.set('comment', comment);
  }
  // A cold Spark invoice worker can use its full 60-second server deadline.
  const localIssuer = url.origin === (PUSH_SERVER || 'https://push.nostr.buzz');
  const deadline = AbortSignal.timeout(localIssuer ? 70_000 : 15_000);
  const invoiceSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let body: { pr?: string; status?: string; reason?: string };
  try {
    const response = await fetch(url, { signal: invoiceSignal });
    body = await response.json();
    if (!response.ok) throw new Error(body.reason || t("Couldn't reach their Lightning wallet."));
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error(t('The wallet took too long to create an invoice. Try again.'), { cause: error });
    throw error;
  }
  if (body?.status === 'ERROR' || typeof body?.pr !== 'string') throw new Error(body?.reason || "Their wallet didn't send an invoice.");
  let invoice: ReturnType<typeof decodeMainnetInvoice>;
  try {
    invoice = decodeMainnetInvoice(body.pr);
  } catch {
    throw new Error(t("Their wallet didn't send a valid invoice."));
  }
  if (invoice.msats !== msats) throw new Error(t('The invoice amount is wrong.'));
  if (invoice.expiresAt <= Date.now() / 1000) throw new Error(t('Invoice expired'));
  // Our issuer promises an exact request hash. Some external zap providers sign a
  // BOLT11 using their own description even when the callback accepts the zap.
  if (signedJson !== undefined && !matchesDescriptionHash(invoice.descriptionHash, signedJson)
      && (localIssuer || isLocalWalletAddress(pay.payUrl) || !pay.allowsNostr || !pay.nostrPubkey)) {
    throw new Error(t("The recipient's invoice doesn't match your signed zap request."));
  }
  return invoice.invoice;
}

/** A browser wallet may accept the payment before it can provide settlement proof. */
export async function payWithWebLN(invoice: string, signal?: AbortSignal): Promise<'unavailable' | 'paid' | 'pending'> {
  const wallet = window.webln;
  if (!wallet) return 'unavailable';
  const hash = invoicePaymentHash(invoice);
  if (!hash) throw new Error(t("Their wallet didn't send a valid invoice."));
  await wallet.enable();
  signal?.throwIfAborted();
  try {
    const result = await wallet.sendPayment(invoice);
    return verifiedPreimage(result?.preimage, hash) ? 'paid' : 'pending';
  } catch (error) {
    if (alreadyPaid(error) || uncertainPayment(error)) return 'pending';
    throw error;
  }
}

/** Sats in a zap receipt (kind 9735), from its invoice. */
export function zapReceiptSats(receipt: NostrEvent): number {
  const bolt11 = receipt.tags.find(([name]) => name === 'bolt11')?.[1];
  if (!bolt11) return 0;
  try {
    return invoiceSats(bolt11);
  } catch {
    return 0;
  }
}

/** Who sent a zap: the author of the zap request inside the receipt. */
export function zapSender(receipt: NostrEvent): string | undefined {
  const description = receipt.tags.find(([name]) => name === 'description')?.[1];
  if (!description) return undefined;
  try {
    const request = JSON.parse(description) as { pubkey?: unknown };
    return typeof request.pubkey === 'string' && /^[0-9a-f]{64}$/.test(request.pubkey) ? request.pubkey : undefined;
  } catch {
    return undefined;
  }
}

export function formatSats(sats: number): string {
  if (sats >= 1_000_000) return `${(sats / 1_000_000).toFixed(sats >= 10_000_000 ? 0 : 1)}M`;
  if (sats >= 1000) return `${(sats / 1000).toFixed(sats >= 10_000 ? 0 : 1)}k`;
  return String(sats);
}
