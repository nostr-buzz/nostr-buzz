import type { NostrEvent } from '@nostrify/nostrify';
import { verifyEvent } from 'nostr-tools/pure';

import { decodeMainnetInvoice, matchesDescriptionHash, verifiedPreimage } from '@/lib/wallet/bolt11';
import { EMOJI_PACK_KIND, notificationTarget, socialAddress, type NotificationTarget } from '@/lib/social/notificationTarget';

const HEX64 = /^[0-9a-f]{64}$/;

export interface ZapNotification {
  paymentHash: string;
  actor: string;
  anonymous: boolean;
  sats: number;
  comment: string;
  targetId?: string;
  addressTarget?: NotificationTarget;
}

/** Bound the work before hashing relay input. Verify a fresh event without a cached signature verdict. */
function signed(event: NostrEvent, kind: number): boolean {
  if (event?.kind !== kind || !Number.isSafeInteger(event.created_at) || event.created_at < 0 ||
      typeof event.content !== 'string' || event.content.length > 16_384 ||
      typeof event.id !== 'string' || !HEX64.test(event.id) || typeof event.pubkey !== 'string' || !HEX64.test(event.pubkey) ||
      typeof event.sig !== 'string' || !/^[0-9a-f]{128}$/.test(event.sig) ||
      !Array.isArray(event.tags) || event.tags.length > 256) return false;
  let remaining = 65_536 - event.content.length;
  for (const tag of event.tags) {
    if (!Array.isArray(tag) || !tag.length || tag.length > 64) return false;
    for (const field of tag) {
      if (typeof field !== 'string') return false;
      remaining -= field.length + 1;
      if (remaining < 0) return false;
    }
  }
  const { id, sig, pubkey, created_at, tags, content } = event;
  return verifyEvent({ id, sig, pubkey, created_at, kind, tags, content });
}

/** Optional singleton tags must be unambiguous even if two copies have identical values. */
function value(event: NostrEvent, name: string): string | undefined {
  const matches = event.tags.filter(tag => tag[0] === name);
  if (!matches.length) return undefined;
  if (matches.length > 1 || !matches[0][1]) throw new Error('Invalid zap tag');
  return matches[0][1];
}

function consistentTarget(request: NostrEvent, receipt: NostrEvent): boolean {
  const target = value(request, 'e');
  const coordinate = value(request, 'a');
  if (value(receipt, 'e') !== target || value(receipt, 'a') !== coordinate || (target && !HEX64.test(target))) return false;

  const requestKind = value(request, 'k');
  const receiptKind = value(receipt, 'k');
  if (requestKind && receiptKind && requestKind !== receiptKind) return false;
  const kind = requestKind ?? receiptKind;
  if (kind && (!/^(0|[1-9]\d{0,4})$/.test(kind) || Number(kind) > 65535)) return false;
  if (!coordinate) return true;
  const parts = /^(0|[1-9]\d{0,4}):[0-9a-f]{64}:([\s\S]*)$/.exec(coordinate);
  if (!parts || (kind && kind !== parts[1])) return false;
  const n = Number(parts[1]);
  return (n >= 30000 && n < 40000) || ((n === 0 || n === 3 || (n >= 10000 && n < 20000)) && !parts[2]);
}

function parseReceipt(receipt: NostrEvent, owner: string, issuers: readonly string[],
  blocked: ReadonlySet<string> | undefined, use: 'notification' | 'social') {
  try {
    const authorized = issuers.includes(receipt.pubkey);
    if (!HEX64.test(owner) || (use === 'notification' && !authorized) ||
        !signed(receipt, 9735) || value(receipt, 'p') !== owner) return;
    const raw = value(receipt, 'description');
    const invoice = value(receipt, 'bolt11');
    if (!raw || raw.length > 32_768 || !invoice || invoice.length > 16_384 || !/^lnbc/i.test(invoice) || invoice !== invoice.trim()) return;

    const request = JSON.parse(raw) as NostrEvent;
    if (!signed(request, 9734) || blocked?.has(request.pubkey) || value(request, 'p') !== owner) return;
    const issuer = value(request, 'P');
    const payer = value(receipt, 'P');
    if ((issuer && issuer !== receipt.pubkey) || (payer && payer !== request.pubkey) || !consistentTarget(request, receipt)) return;

    const { paymentHash, descriptionHash, msats } = decodeMainnetInvoice(invoice);
    if (msats <= 0) return;
    const amount = value(request, 'amount');
    const preimage = value(receipt, 'preimage');
    if ((amount && amount !== String(msats)) || (preimage && !verifiedPreimage(preimage, paymentHash))) return;

    const committed = matchesDescriptionHash(descriptionHash, raw);
    // Some providers reuse a description hash. Accept their attestation only when
    // the authorized receipt names the signed payer and the request fixes the amount.
    const attested = authorized && payer === request.pubkey && amount === String(msats);
    if (descriptionHash !== undefined && !committed && !attested) return;
    const verified = authorized && (committed || attested);
    if (use === 'notification' && !verified) return;
    const receiptAmount = value(receipt, 'amount');
    if (receiptAmount && receiptAmount !== String(msats)) return;
    if (use === 'social') {
      // Without a request commitment, require a preimage and either the request amount or the receipt's signed payer tag.
      if (!verified && descriptionHash === undefined && (!preimage || (!amount && !payer))) return;
    }

    const anonymous = request.tags.some(([name]) => name === 'anon') || receipt.tags.some(([name]) => name === 'anon');
    const address = request.tags.find(([name]) => name === 'a');
    const coordinate = socialAddress(address?.[1]);
    const addressTarget = coordinate?.pubkey === owner ? notificationTarget(coordinate, address?.[2] ? [address[2]] : []) : undefined;
    // Keep the payment, but a conflicting pack coordinate must not fall through to a note link.
    const targetId = !addressTarget && address?.[1]?.startsWith(EMOJI_PACK_KIND + ':') ? undefined : value(request, 'e');
    const zap: ZapNotification = { paymentHash, actor: anonymous ? '' : request.pubkey, anonymous, sats: msats / 1000,
      comment: anonymous ? '' : request.content.trim(), ...(targetId && { targetId }), ...(addressTarget && { addressTarget }) };
    return { zap, verified, requestId: request.id };
  } catch {
    return undefined;
  }
}

/** Only a receipt signed by a current authorized issuer can trigger an alert. */
export function parseZapNotification(receipt: NostrEvent, owner: string, issuers: readonly string[],
  blocked?: ReadonlySet<string>): ZapNotification | undefined {
  return parseReceipt(receipt, owner, issuers, blocked, 'notification')?.zap;
}

/** A signed social report can carry an optional request amount. The signed invoice supplies the displayed amount. */
export function parseSocialZapReceipt(receipt: NostrEvent, owner: string, issuers: readonly string[],
  blocked?: ReadonlySet<string>): (ZapNotification & { verified: boolean; requestId: string }) | undefined {
  const parsed = parseReceipt(receipt, owner, issuers, blocked, 'social');
  if (parsed) return { ...parsed.zap, verified: parsed.verified, requestId: parsed.requestId };
}
