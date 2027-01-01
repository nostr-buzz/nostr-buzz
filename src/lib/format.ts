import type { NostrMetadata } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { nicknameOf } from '@/lib/nicknames';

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

/** What someone is called on this screen: the user's own name for them first. Never for text that leaves the app. */
export function displayName(pubkey: string, metadata?: NostrMetadata): string {
  return nicknameOf(pubkey) ?? publicName(pubkey, metadata);
}

/** To look someone up by: the user's own name for them and the public one. */
export function searchName(pubkey: string, metadata?: NostrMetadata): string {
  return `${nicknameOf(pubkey) ?? ''} ${publicName(pubkey, metadata)}`;
}

/** The name everyone sees: for what is sent, shared or saved as a file. */
export function publicName(pubkey: string, metadata?: NostrMetadata): string {
  const name = metadata?.display_name?.trim() || metadata?.name?.trim();
  return name || shortNpub(pubkey);
}

/** A media time: m:ss, or h:mm:ss past an hour. */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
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

/** A web address without the parts everyone knows: "site.com/page". */
export function prettyLink(url: string): string {
  return url.replace(/^https:\/\/(?:www\.)?/, '').replace(/\/$/, '');
}

/** "_@domain.com" is the domain's own name: show just the domain. */
export function prettyNip05(nip05: string): string {
  return nip05.startsWith('_@') ? nip05.slice(2) : nip05;
}
