import type { NostrEvent } from '@nostrify/nostrify';

const HEX = /^[0-9a-f]{64}$/;

/** The message this one answers: a quote (`q`, in relay groups) or a marked reply (NIP-10). */
export function repliedId(message: NostrEvent): string | undefined {
  return message.tags.find(([name, id, , marker]) => HEX.test(id ?? '') && (name === 'q' || (name === 'e' && marker === 'reply')))?.[1];
}

/** What a message says, without the link to the one it answers that group apps put first. */
export function roomText(message: NostrEvent): string {
  return message.tags.some(([name]) => name === 'q')
    ? message.content.replace(/^\s*nostr:(?:nevent|note)1[0-9a-z]+\s*/i, '')
    : message.content;
}

/** Said by the same person soon after: drawn without the name again. */
export const continuesMessage = (before: NostrEvent | undefined, message: NostrEvent): boolean =>
  !!before && before.pubkey === message.pubkey && message.created_at - before.created_at < 5 * 60;
