/** Classified listings (NIP-99): things for sale or on offer, with a price, photos and a place. */
import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { decodeGeohash, type LatLon } from '@/lib/geohash';
import { locale, t, tf } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';

/** An active listing (addressable). */
export const LISTING = 30402;
/** A draft or inactive listing: same shape, not shown. */
export const LISTING_DRAFT = 30403;

export const MAX_LISTING_PHOTOS = 10;
const SATS_PER_BTC = 100_000_000;
/** Every bitcoin there will ever be, in sats: no price is above it. */
const MAX_SATS = 21_000_000 * SATS_PER_BTC;

export interface Price {
  amount: number;
  /** Upper case: an ISO 4217 code, BTC, or SAT for satoshis. */
  currency: string;
  /** For something paid again and again: hour, day, week, month or year. */
  frequency?: string;
}

export interface Listing {
  event: NostrEvent;
  author: string;
  identifier: string;
  coordinate: string;
  title: string;
  summary: string;
  /** Markdown. */
  description: string;
  images: string[];
  price?: Price;
  location?: string;
  place?: LatLon;
  hashtags: string[];
  sold: boolean;
  publishedAt: number;
  /** When it stops being on offer (NIP-40). */
  expiresAt?: number;
}

function first(event: NostrEvent, name: string): string | undefined {
  return event.tags.find(([key]) => key === name)?.[1];
}

/** SATS, sat and satoshis all mean SAT; XBT means BTC. Undefined unless it looks like a currency code. */
export function normalizeCurrency(value: string | undefined): string | undefined {
  const code = (value ?? '').trim().toUpperCase();
  if (/^(?:SATS?|SATOSHIS?)$/.test(code)) return 'SAT';
  if (code === 'XBT') return 'BTC';
  return /^[A-Z]{3,5}$/.test(code) ? code : undefined;
}

export function parsePrice(tag: string[] | undefined): Price | undefined {
  if (!tag || tag[0] !== 'price') return undefined;
  const amount = Number((tag[1] ?? '').trim().replace(/[,_\s]/g, ''));
  const currency = normalizeCurrency(tag[2]) ?? 'SAT';
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e15) return undefined;
  const frequency = (tag[3] ?? '').trim().toLowerCase().slice(0, 20) || undefined;
  return { amount, currency, frequency };
}

/** What the price comes to in sats, when it can be worked out: from sats, bitcoin, or dollars at `usdPerBtc`. */
export function priceSats(price: Price | undefined, usdPerBtc?: number): number | undefined {
  if (!price || price.amount <= 0) return undefined;
  const sats = price.currency === 'SAT' ? price.amount
    : price.currency === 'BTC' ? price.amount * SATS_PER_BTC
    : price.currency === 'USD' && usdPerBtc ? (price.amount / usdPerBtc) * SATS_PER_BTC
    : undefined;
  if (sats === undefined) return undefined;
  const rounded = Math.max(1, Math.round(sats));
  return rounded <= MAX_SATS ? rounded : undefined;
}

const PERIODS: Record<string, () => string> = {
  hour: () => t('hour'), day: () => t('day'), week: () => t('week'), month: () => t('month'), year: () => t('year'),
};

/** "$50", "21,000 sats", "€15 / month", "Free". */
export function formatPrice(price: Price | undefined): string {
  if (!price) return t('Ask the seller');
  if (price.amount === 0) return t('Free');
  const whole = Number.isInteger(price.amount);
  let text: string;
  if (price.currency === 'SAT') text = tf('{n} sats', { n: new Intl.NumberFormat(locale()).format(price.amount) });
  else if (price.currency === 'BTC') text = `₿${new Intl.NumberFormat(locale(), { maximumFractionDigits: 8 }).format(price.amount)}`;
  else {
    try {
      text = new Intl.NumberFormat(locale(), { style: 'currency', currency: price.currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })
        .format(price.amount);
    } catch {
      text = `${new Intl.NumberFormat(locale()).format(price.amount)} ${price.currency}`;
    }
  }
  if (!price.frequency) return text;
  return `${text} / ${PERIODS[price.frequency]?.() ?? price.frequency}`;
}

export function listingCoordinate(pubkey: string, identifier: string): string {
  return `${LISTING}:${pubkey}:${identifier}`;
}

/** A listing with a title, or undefined. */
export function parseListing(event: NostrEvent): Listing | undefined {
  if (event.kind !== LISTING) return undefined;
  const identifier = first(event, 'd');
  if (identifier === undefined || identifier.length > 256) return undefined;
  const title = (first(event, 'title') ?? '').trim().slice(0, 200);
  if (!title) return undefined;
  const published = Number(first(event, 'published_at'));
  const expiration = Number(first(event, 'expiration'));
  const geohash = first(event, 'g');
  return {
    event,
    author: event.pubkey,
    identifier,
    coordinate: listingCoordinate(event.pubkey, identifier),
    title,
    summary: (first(event, 'summary') ?? '').trim().slice(0, 500),
    description: event.content.slice(0, 20_000),
    images: [...new Set(event.tags.filter(([key]) => key === 'image').map(([, url]) => sanitizeUrl(url))
      .filter((url): url is string => !!url))].slice(0, 12),
    price: parsePrice(event.tags.find(([key]) => key === 'price')),
    location: (first(event, 'location') ?? '').trim().slice(0, 200) || undefined,
    place: geohash && geohash.trim().length >= 5 ? decodeGeohash(geohash) : undefined,
    hashtags: [...new Set(event.tags.filter(([key, value]) => key === 't' && value?.trim())
      .map(([, value]) => value.trim().toLowerCase().slice(0, 40)))].slice(0, 10),
    sold: (first(event, 'status') ?? '').trim().toLowerCase() === 'sold',
    publishedAt: Number.isInteger(published) && published > 0 && published <= event.created_at + 3600 ? published : event.created_at,
    expiresAt: Number.isInteger(expiration) && expiration > 0 ? expiration : undefined,
  };
}

/** The newest version of each listing (an address can be published many times). */
export function latestListings(events: NostrEvent[]): Listing[] {
  const newest = new Map<string, NostrEvent>();
  for (const event of events) {
    const identifier = first(event, 'd');
    if (event.kind !== LISTING || identifier === undefined) continue;
    const key = listingCoordinate(event.pubkey, identifier);
    const known = newest.get(key);
    if (!known || event.created_at > known.created_at || (event.created_at === known.created_at && event.id < known.id)) newest.set(key, event);
  }
  return [...newest.values()].flatMap((event) => parseListing(event) ?? []);
}

export function listingRoute(listing: Pick<Listing, 'author' | 'identifier'>, relays: string[] = []): string {
  return '/' + nip19.naddrEncode({ kind: LISTING, pubkey: listing.author, identifier: listing.identifier, relays: relays.slice(0, 2) });
}

export interface ListingDraft {
  identifier: string;
  title: string;
  description: string;
  images: string[];
  /** None: ask the seller. */
  price?: Price;
  location?: string;
  hashtags: string[];
  sold: boolean;
  publishedAt: number;
}

/** Tags this app writes; any other tag of an edited listing (shipping, a geohash, links) is kept. */
const MANAGED = new Set(['d', 'title', 'summary', 'published_at', 'location', 'price', 'status', 't', 'image', 'alt', 'client']);

/** A one-line summary for clients that show one: the start of the description. */
function summaryOf(description: string): string {
  const line = description.replace(/[#*_>`[\]]/g, '').split('\n').map((part) => part.trim()).find(Boolean) ?? '';
  return line.length > 140 ? `${line.slice(0, 139).trimEnd()}…` : line;
}

export function listingTags(draft: ListingDraft, base: string[][] = []): string[][] {
  const summary = summaryOf(draft.description);
  return [
    ['d', draft.identifier],
    ['title', draft.title],
    ...(summary ? [['summary', summary]] : []),
    ['published_at', String(draft.publishedAt)],
    ...(draft.location ? [['location', draft.location]] : []),
    ...(draft.price ? [['price', String(draft.price.amount), draft.price.currency, ...(draft.price.frequency ? [draft.price.frequency] : [])]] : []),
    ['status', draft.sold ? 'sold' : 'active'],
    ...draft.hashtags.map((tag) => ['t', tag]),
    ...draft.images.slice(0, MAX_LISTING_PHOTOS).map((url) => ['image', url]),
    ...base.filter(([name]) => !MANAGED.has(name)),
    ['alt', `Listing: ${draft.title}`],
  ];
}
