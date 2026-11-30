import { sha256 } from '@noble/hashes/sha2.js';
import type { NostrEvent } from '@nostrify/nostrify';
import { hex } from '@scure/base';
import { verifyEvent } from 'nostr-tools/pure';

import { decodeMainnetInvoice, verifiedPreimage } from '@/lib/wallet/bolt11';

const HEX64 = /^[0-9a-f]{64}$/;

export interface ZapNotification {
  paymentHash: string;
  actor: string;
  anonymous: boolean;
  sats: number;
  comment: string;
  targetId?: string;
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

/**
 * Authenticate a mainnet receipt against the recipient's independently discovered issuers.
 * An optional block list applies to the signed public request key before anonymous details are erased.
 */
export function parseZapNotification(receipt: NostrEvent, owner: string, issuers: readonly string[],
  blocked?: ReadonlySet<string>): ZapNotification | undefined {
  try {
    if (!HEX64.test(owner) || !issuers.includes(receipt.pubkey) || !signed(receipt, 9735) || value(receipt, 'p') !== owner) return;
    const raw = value(receipt, 'description');
    const invoice = value(receipt, 'bolt11');
    if (!raw || raw.length > 32_768 || !invoice || invoice.length > 16_384 || !/^lnbc/i.test(invoice) || invoice !== invoice.trim()) return;

    const request = JSON.parse(raw) as NostrEvent;
    if (!signed(request, 9734) || blocked?.has(request.pubkey) || value(request, 'p') !== owner) return;
    const issuer = value(request, 'P');
    const payer = value(receipt, 'P');
    if ((issuer && issuer !== receipt.pubkey) || (payer && payer !== request.pubkey) || !consistentTarget(request, receipt)) return;

    const { paymentHash, descriptionHash, msats } = decodeMainnetInvoice(invoice);
    if (msats <= 0 || descriptionHash !== hex.encode(sha256(new TextEncoder().encode(raw)))) return;
    const amount = value(request, 'amount');
    const preimage = value(receipt, 'preimage');
    if ((amount && amount !== String(msats)) || (preimage && !verifiedPreimage(preimage, paymentHash))) return;

    const anonymous = request.tags.some(([name]) => name === 'anon') || receipt.tags.some(([name]) => name === 'anon');
    const targetId = value(request, 'e');
    return { paymentHash, actor: anonymous ? '' : request.pubkey, anonymous, sats: msats / 1000,
      comment: anonymous ? '' : request.content.trim(), ...(targetId && { targetId }) };
  } catch {
    return undefined;
  }
}
