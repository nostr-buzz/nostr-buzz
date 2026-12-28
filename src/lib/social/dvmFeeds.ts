import type { NostrEvent } from '@nostrify/nostrify';

import { sanitizeUrl } from '@/lib/sanitize';

/**
 * Custom feeds from feed services (NIP-90 "content discovery" data vending machines, found
 * through their NIP-89 announcements). The app asks a service for a feed with a kind 5300 job
 * request; the service answers with a kind 6300 result whose content lists the posts.
 *
 * Requests are signed with a new throwaway key each time, so asking needs no login, no signer
 * prompt, and links nothing to the person. Personalized feeds get the person's public key as a
 * parameter (that is what makes them personal); others get nothing about them.
 */
export const FEED_REQUEST = 5300;
export const FEED_RESULT = 6300;
export const JOB_FEEDBACK = 7000;
export const HANDLER_INFO = 31990;

/** Where feed services listen and answer; the busiest ones all use these. */
export const DVM_RELAYS = ['wss://relay.damus.io/', 'wss://nos.lol/', 'wss://relay.primal.net/'];
export const MAX_SAVED_FEEDS = 8;
/** A feed lists at most this many posts. */
const MAX_POSTS = 200;

const HEX = /^[0-9a-f]{64}$/;
const ADDRESS = /^31990:([0-9a-f]{64}):([^\n\r]{1,200})$/;

/** A feed service, as its announcement describes it. */
export interface FeedService {
  /** `31990:<pubkey>:<d>` */
  address: string;
  pubkey: string;
  name: string;
  about: string;
  picture?: string;
  /** Made for one person: needs their public key. */
  personalized: boolean;
  /** It asks for sats: only ever paid when the person confirms the invoice. */
  paid: boolean;
  /** It reads requests locked to its key. */
  encrypted: boolean;
  /** Feeds it served lately (how the list is ordered). */
  activity: number;
}

/** A feed the person added to Home: its address, and its name for the tab. */
export interface SavedFeed {
  a: string;
  name: string;
  /** A personalized feed: requests carry the person's public key. */
  personal?: boolean;
  /** The service reads locked requests: only it learns who asks. */
  encrypted?: boolean;
}

export function parseFeedAddress(address: string): { pubkey: string; identifier: string } | undefined {
  const match = ADDRESS.exec(address);
  return match ? { pubkey: match[1], identifier: match[2] } : undefined;
}

/** Plain text of at most `max` characters, without control characters. */
function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return [...text].length > max ? `${[...text].slice(0, max - 1).join('')}…` : text;
}

export function isSavedFeed(value: unknown): value is SavedFeed {
  if (!value || typeof value !== 'object') return false;
  const { a, name, personal, encrypted } = value as Record<string, unknown>;
  return typeof a === 'string' && !!parseFeedAddress(a) && typeof name === 'string' && name.length > 0 && name.length <= 80
    && (personal === undefined || typeof personal === 'boolean')
    && (encrypted === undefined || typeof encrypted === 'boolean');
}

/** A feed service's announcement, or undefined (another kind of service, no name). */
export function parseFeedService(event: NostrEvent, activity: number): FeedService | undefined {
  if (event.kind !== HANDLER_INFO || !HEX.test(event.pubkey)) return undefined;
  if (!event.tags.some(([name, value]) => name === 'k' && value === String(FEED_REQUEST))) return undefined;
  const identifier = event.tags.find(([name]) => name === 'd')?.[1];
  const address = identifier !== undefined ? `${HANDLER_INFO}:${event.pubkey}:${identifier}` : '';
  if (!parseFeedAddress(address)) return undefined;
  let info: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(event.content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    info = parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const amount = info.amount;
  const paid = amount !== undefined && amount !== null && amount !== '' && amount !== 'free' && Number(amount) !== 0;
  const name = cleanText(info.name, 60);
  if (!name) return undefined;
  return {
    address,
    pubkey: event.pubkey,
    name,
    about: cleanText(info.about, 200),
    picture: sanitizeUrl(typeof info.image === 'string' ? info.image : typeof info.picture === 'string' ? info.picture : undefined),
    personalized: info.personalized === true,
    paid,
    encrypted: info.encryptionSupported === true,
    activity,
  };
}

/** What the service must know to make a personal feed. */
export const feedParams = (user?: string): string[][] => user ? [['param', 'user', user]] : [];

/** The tags of a request for `service`'s feed. `locked`: its parameters are in the content, encrypted. */
export function feedRequestTags(service: string, user?: string, locked = false): string[][] {
  return [
    ['p', service],
    ['relays', ...DVM_RELAYS],
    ...(locked ? [['encrypted']] : feedParams(user)),
    ['alt', 'NIP90 Content Discovery Request'],
  ];
}

/** The posts a feed result lists, in its order: event ids from its `["e", <id>]` entries. */
export function feedResultIds(content: string): string[] {
  let entries: unknown;
  try {
    entries = JSON.parse(content);
  } catch {
    return [];
  }
  if (!Array.isArray(entries)) return [];
  const ids = new Set<string>();
  for (const entry of entries) {
    if (Array.isArray(entry) && entry[0] === 'e' && typeof entry[1] === 'string' && HEX.test(entry[1])) ids.add(entry[1]);
    if (ids.size >= MAX_POSTS) break;
  }
  return [...ids];
}

/** The Lightning invoice a service sent with its feedback. */
export function feedbackInvoice(event: NostrEvent): string | undefined {
  const invoice = event.tags.find(([name]) => name === 'amount')?.[2]?.trim().toLowerCase();
  return invoice && /^lnbc[0-9a-z]{50,4000}$/.test(invoice) ? invoice : undefined;
}

/** Why a service stopped: it wants to be paid, or it failed. */
export function feedbackProblem(event: NostrEvent): 'payment' | 'error' | undefined {
  const status = event.tags.find(([name]) => name === 'status')?.[1];
  return status === 'payment-required' ? 'payment' : status === 'error' ? 'error' : undefined;
}
