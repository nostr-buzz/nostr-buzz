import type { NostrMetadata } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

export function dayKey(seconds: number): number {
  const date = new Date(seconds * 1000);
  return date.setHours(0, 0, 0, 0);
}

export function shortNpub(pubkey: string): string {
  try {
    const npub = nip19.npubEncode(pubkey);
    return `${npub.slice(0, 10)}…${npub.slice(-4)}`;
  } catch {
    return `${pubkey.slice(0, 8)}…`;
  }
}

export function displayName(pubkey: string, metadata?: NostrMetadata): string {
  const name = metadata?.display_name?.trim() || metadata?.name?.trim();
  return name || shortNpub(pubkey);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

/** "_@domain.com" is the domain's own name: show just the domain. */
export function prettyNip05(nip05: string): string {
  return nip05.startsWith('_@') ? nip05.slice(2) : nip05;
}
