import { npubEncode } from 'nostr-tools/nip19';
import { useSyncExternalStore } from 'react';

import { NIP05_DOMAIN } from '@/lib/nip05';
import { PUSH_SERVER } from '@/lib/push/client';

/**
 * The address of a person's page: /name for an address of our own (name@nostr.buzz), /name@site.com
 * for any other Nostr address (NIP-05) that was checked, and /npub1… for everyone else. Only addresses their own site confirmed are used, so a page
 * is never named after a claim. They are kept on this device, so links are right at once and a
 * page opens again when the site, or the network, is away.
 */
const ADDRESS = /^[a-z0-9._-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const STORE = 'nostr-buzz:profile-addresses';
const MAX_KEPT = 1000;
/** Links stop using an address that was not confirmed again for this long. */
const FRESH_MS = 14 * 86_400_000;

type Kept = { address: string; at: number };
let kept: Map<string, Kept> | undefined;
const listeners = new Set<() => void>();

/** An address as pages are named by, or undefined when it is not one. */
export function cleanAddress(value: unknown): string | undefined {
  const address = typeof value === 'string' ? value.trim().toLowerCase().replace(/^@/, '_@') : '';
  return ADDRESS.test(address) ? address : undefined;
}

/** A name of ours that can stand alone. One with a dot could be a file, so it keeps its site. */
const SHORT = /^[a-z0-9][a-z0-9_-]{1,29}$/;
/** Words that are, or could become, pages and folders of the site itself. The server gives them to nobody. */
const TAKEN = new Set([
  'about', 'account', 'app', 'apps', 'article', 'assets', 'badges', 'blog', 'books', 'buzz-connect', 'calls', 'chat', 'chats', 'download', 'emojis', 'events', 'explore', 'feed',
  'games', 'groups', 'help', 'hive', 'home', 'icons', 'index', 'invite', 'join', 'library', 'live', 'livekit', 'login', 'logout', 'media', 'meeting', 'messages', 'models', 'more', 'music',
  'notifications', 'open', 'pay', 'people', 'privacy', 'profile', 'reads', 'remoteloginsuccess', 'rooms', 'search', 'settings', 'share', 'share-card', 'signup', 'social', 'sounds', 'status', 'terms', 'themes', 'wallet',
]);
const canBeShort = (name: string) => SHORT.test(name) && !TAKEN.has(name) && !/^(?:npub|nprofile|note|nevent|naddr|nsec)1/.test(name);

/** The Nostr address a page's own address stands for: "milad" is milad@nostr.buzz. */
export function addressOf(segment: string | undefined): string | undefined {
  if (!segment || segment.includes('@')) return cleanAddress(segment);
  const name = segment.toLowerCase();
  return canBeShort(name) ? `${name}@${NIP05_DOMAIN}` : undefined;
}

/** Whether a path is somebody's page. */
export function isPersonPath(pathname: string): boolean {
  const segment = /^\/([^/]+)\/?$/.exec(pathname)?.[1];
  return !!segment && (/^(?:npub|nprofile)1/i.test(segment) || !!addressOf(segment));
}

function all(): Map<string, Kept> {
  if (kept) return kept;
  kept = new Map();
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    for (const [pubkey, address, at] of Array.isArray(value) ? value as unknown[][] : []) {
      if (typeof pubkey === 'string' && /^[0-9a-f]{64}$/.test(pubkey) && typeof address === 'string' && ADDRESS.test(address) && typeof at === 'number') kept.set(pubkey, { address, at });
    }
  } catch { /* Unreadable or blocked storage: it fills again. */ }
  return kept;
}

let saving: ReturnType<typeof setTimeout> | undefined;
function save() {
  if (saving === undefined) return;
  clearTimeout(saving);
  saving = undefined;
  try { localStorage.setItem(STORE, JSON.stringify([...all()].map(([pubkey, { address, at }]) => [pubkey, address, at]))); } catch { /* Full or blocked storage. */ }
}
function changed() {
  for (const listener of listeners) listener();
  // A page of posts confirms many at once.
  saving ??= setTimeout(save, 1000);
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', save);

/** The site of this address just confirmed that it is this person's. */
export function keepAddress(pubkey: string, value: string) {
  const address = cleanAddress(value);
  // Without the server nobody else could open such a link.
  if (!address || !PUSH_SERVER) return;
  const people = all();
  const known = people.get(pubkey)?.address === address;
  if (!known) for (const [other, entry] of people) if (entry.address === address) people.delete(other);
  people.delete(pubkey);
  people.set(pubkey, { address, at: Date.now() });
  if (people.size > MAX_KEPT) people.delete(people.keys().next().value!);
  changed();
}

/** The address is no longer theirs, or they no longer use it. */
export function dropAddress(pubkey: string) {
  if (all().delete(pubkey)) changed();
}

/** Whose address this is, as last confirmed here. */
export function addressOwner(value: string | undefined): string | undefined {
  const address = cleanAddress(value);
  if (address) for (const [pubkey, entry] of all()) if (entry.address === address) return pubkey;
}

/** Where a person's page is. */
export function profilePath(pubkey: string): string {
  const entry = all().get(pubkey);
  if (!entry || Date.now() - entry.at >= FRESH_MS) return `/${npubEncode(pubkey)}`;
  const [name, domain] = entry.address.split('@');
  return `/${domain === NIP05_DOMAIN && canBeShort(name) ? name : entry.address}`;
}

export const watchAddresses = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The same, kept current while it shows: for links people copy and for the page itself. */
export const useProfilePath = (pubkey: string): string => useSyncExternalStore(watchAddresses, () => pubkey && profilePath(pubkey));
export const useAddressOwner = (address: string | undefined): string | undefined => useSyncExternalStore(watchAddresses, () => addressOwner(address));
