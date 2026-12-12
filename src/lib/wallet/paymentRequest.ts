import { bech32 } from '@scure/base';

import { WEBSITE_URL } from '@/lib/desktop';
import { decodeMainnetInvoice, invoiceExpiresAt, invoiceMsats } from '@/lib/wallet/bolt11';
import { isPublicHttpsUrl, lnurlOf } from '@/lib/zap';

const ADDRESS = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}$/i;

export interface PaymentRequest {
  value: string;
  step: { name: 'amount'; lnurl: string; label: string } | { name: 'confirm'; invoice: string; sats: number; label: string };
}

export function invoiceError(invoice: string): string | undefined {
  const expiresAt = invoiceExpiresAt(invoice);
  if (expiresAt === undefined) return "This invoice can't be read.";
  if (expiresAt <= Date.now() / 1000) return 'This invoice has expired. Ask for a new one.';
}

export function isPaymentLink(url: URL) {
  return !url.username && !url.password && url.pathname === '/pay' &&
    (url.origin === WEBSITE_URL || url.origin === globalThis.location?.origin);
}

export function sharedPaymentRequest(fragment: string): PaymentRequest {
  if (fragment.length > 16_384) throw new Error('Invalid payment link');
  let raw: string;
  try { raw = decodeURIComponent(fragment.slice(1)); } catch { throw new Error('Invalid payment link'); }
  if (/^lnbc[0-9a-z]+$/i.test(raw)) decodeMainnetInvoice(raw);
  else if (!ADDRESS.test(raw)) throw new Error('Invalid payment link');
  return paymentRequest(raw);
}

/** Read a destination locally. BIP21's Lightning option contains a BOLT11 invoice. */
export function paymentRequest(raw: string): PaymentRequest {
  const trimmed = raw.trim();
  let value = trimmed.replace(/^lightning:(?:\/\/)?/i, '');
  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed);
    if (isPaymentLink(url)) return sharedPaymentRequest(url.hash);
  }
  const bitcoin = /^bitcoin:/i.test(trimmed);
  if (bitcoin) {
    const invoices: string[] = [];
    for (const [key, param] of new URL(trimmed).searchParams) {
      if (/^(?:req-)?lightning$/i.test(key)) invoices.push(param);
      else if (/^req-/i.test(key)) throw new Error('This Bitcoin request has unsupported required options.');
    }
    if (invoices.length !== 1 || !invoices[0]) throw new Error('Choose a Bitcoin QR with a single Lightning invoice.');
    value = invoices[0];
  }
  if (/^ln(?:bc|tb|sb)[0-9a-z]+$/i.test(value)) {
    const problem = invoiceError(value);
    if (problem) throw new Error(problem);
    const sats = invoiceMsats(value) / 1000;
    if (!sats) throw new Error('This invoice has no amount. Ask for one with an amount.');
    const invoice = value.toLowerCase();
    return { value: invoice, step: { name: 'confirm', invoice, sats, label: 'Payment request' } };
  }
  if (bitcoin) throw new Error('The Lightning option must contain a Lightning invoice.');
  const address = ADDRESS.test(value) ? value : undefined;
  const lud06 = /^lnurl1/i.test(value) && bech32.decodeUnsafe(value, false)?.prefix === 'lnurl' ? value : undefined;
  // Some wallets encode the HTTPS pay endpoint directly or use the lnurlp scheme.
  const endpoint = value.replace(/^lnurlp:\/\//i, 'https://');
  const direct = isPublicHttpsUrl(endpoint) && (
    /^lnurlp:\/\//i.test(value) || /^\/\.well-known\/lnurlp\/[^/]+\/?$/.test(new URL(endpoint).pathname)
  );
  const lnurl = direct ? endpoint : lnurlOf({ lud16: address, lud06 });
  if (!lnurl) throw new Error('Use a Lightning invoice, Lightning address or LNURL-pay code.');
  const url = new URL(lnurl);
  if (url.searchParams.get('tag') === 'login') throw new Error('This QR code is a Lightning sign-in request.');
  return { value, step: { name: 'amount', lnurl, label: address ?? url.hostname } };
}
