import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { validateEvent, verifyEvent } from 'nostr-tools';

const HEX64 = /^[0-9a-f]{64}$/;

/** Read the payer's signed NIP-57 comment, checking an available BOLT11 commitment byte for byte. */
export function zapMessage(value: unknown, amount: number, descriptionHash?: string): string | undefined {
  let event: unknown = value;
  if (typeof value === 'string') {
    try { event = JSON.parse(value); } catch { return; }
  }
  if (!event || typeof event !== 'object' || !('kind' in event) || event.kind !== 9734 || !validateEvent(event) || !('id' in event) || typeof event.id !== 'string' || !('sig' in event) || typeof event.sig !== 'string') return;
  const recipients = event.tags.filter(([t]) => t === 'p');
  const targets = event.tags.filter(([t]) => t === 'e');
  const amounts = event.tags.filter(([t]) => t === 'amount');
  if (recipients.length !== 1 || !HEX64.test(recipients[0][1]) || targets.length > 1 || (targets.length && !HEX64.test(targets[0][1])) ||
      amounts.length > 1 || (amounts.length && amounts[0][1] !== String(amount)) || !verifyEvent({ ...event, id: event.id, sig: event.sig })) return;
  if (descriptionHash) {
    const raw = typeof value === 'string' ? value : JSON.stringify(value);
    if (hex.encode(sha256(new TextEncoder().encode(raw))) !== descriptionHash) return;
  }
  return event.content.trim() || undefined;
}

/** NWC-06 payer metadata submitted to a wallet. Private device notes never enter this structure. */
export function paymentMetadataMessage(metadata: unknown, amount: number, descriptionHash?: string): string | undefined {
  const fields = boundedNwcMetadata(metadata);
  const signed = descriptionHash ? zapMessage(fields.nostr, amount, descriptionHash) : undefined;
  return signed || (typeof fields.comment === 'string' ? fields.comment.trim() || undefined : undefined);
}

export function boundedNwcMetadata(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    try {
      if (JSON.stringify(value).length <= 4096) return value as Record<string, unknown>;
    } catch { /* Unrepresentable metadata is optional. */ }
  }
  return {};
}
