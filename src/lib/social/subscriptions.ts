import type { NostrEvent } from '@nostrify/nostrify';
import { verifyEvent } from 'nostr-tools/pure';

import type { Rumor } from '@/lib/dm/types';
import { locale } from '@/lib/i18n';
import { parseSocialZapReceipt } from '@/lib/social/zapNotification';

/**
 * Monthly creator subscriptions, after the draft NIP-88 "recurring subscriptions" that other
 * apps already publish: a creator offers a tier (kind 37001), a subscriber starts a subscription
 * (kind 7001) and pays it with a zap on that event each month (NIP-57), and a kind 7002 stops it.
 * Whether someone is subscribed is worked out from the zap receipts alone.
 *
 * Posts for subscribers are kind 1 rumors gift wrapped (NIP-59) to each subscriber, with a `k`
 * hint of 1 on the wrap so chat inboxes can leave them alone.
 */
export const TIER_KIND = 37001;
export const SUBSCRIBE_KIND = 7001;
export const UNSUBSCRIBE_KIND = 7002;
/** The `k` hint on the gift wrap of a post for subscribers. */
export const SUBSCRIBER_POST_HINT = '1';
/** The tier this app makes for a creator; tiers from other apps are read too. */
export const OWN_TIER_D = 'nostr.buzz-monthly';

const DAY = 86_400;
/** One payment covers this long. */
export const PERIOD = 30 * DAY;
/** Renew this long before the paid time runs out. */
export const RENEW_AHEAD = DAY;
/** After this long without paying, renewing waits for the person instead of paying on its own. */
export const AUTO_RENEW_LIMIT = 7 * DAY;
export const MIN_PRICE = 1;
export const MAX_PRICE = 1_000_000;
/** A post for subscribers goes to at most this many people. */
export const MAX_RECIPIENTS = 500;

const HEX = /^[0-9a-f]{64}$/;
const DIGITS = /^\d{1,15}$/;
const MAX_TITLE = 80;
const MAX_ABOUT = 2000;
const MAX_PERK = 140;
const MAX_PERKS = 12;

export interface Tier {
  /** `37001:<pubkey>:<d>` */
  address: string;
  id: string;
  pubkey: string;
  d: string;
  title: string;
  about: string;
  perks: string[];
  /** The monthly price. */
  sats: number;
  createdAt: number;
  event: NostrEvent;
}

export interface Subscription {
  id: string;
  subscriber: string;
  creator: string;
  /** The tier's address. */
  address: string;
  /** The price this subscription was made at: the creator's own signed tier when it carries one. */
  sats: number;
  createdAt: number;
  event: NostrEvent;
}

/** A payment towards a subscription: a zap receipt, or one this device made and has not seen a receipt for yet. */
export interface Payment {
  at: number;
  sats: number;
}

function only(event: Pick<NostrEvent, 'tags'>, name: string): string[] | undefined {
  const matches = event.tags.filter(tag => tag[0] === name);
  return matches.length === 1 ? matches[0] : undefined;
}

// Control and bidirectional override characters.
// eslint-disable-next-line no-control-regex
const UNSAFE_LINE = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/g;
// eslint-disable-next-line no-control-regex
const UNSAFE_TEXT = /[\u0000-\u0009\u000b-\u001f\u007f‪-‮⁦-⁩]/g;

/** Plain text for one line: no control characters, collapsed spaces. */
function line(value: string | undefined, max: number): string {
  return (value ?? '').replace(UNSAFE_LINE, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function paragraph(value: string | undefined, max: number): string {
  return (value ?? '').replace(UNSAFE_TEXT, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

/**
 * A monthly price in sats from an `amount` tag: `["amount", "<msats>", "msats", "monthly"]` as the
 * draft writes it, sats in place of msats, or `["amount", "<sats>", "monthly"]` as some apps do.
 */
function monthlySats(tag: string[]): number | undefined {
  const [, value, unit, cadence] = tag;
  if (!value || !DIGITS.test(value)) return;
  const amount = Number(value);
  let sats: number | undefined;
  if (tag.length === 3 && unit === 'monthly') sats = amount;
  else if (cadence === 'monthly' && (unit === 'msat' || unit === 'msats')) sats = amount % 1000 === 0 ? amount / 1000 : undefined;
  else if (cadence === 'monthly' && (unit === 'sat' || unit === 'sats')) sats = amount;
  return sats !== undefined && Number.isSafeInteger(sats) && sats >= MIN_PRICE && sats <= 100 * MAX_PRICE ? sats : undefined;
}

export function tierAddress(pubkey: string, d: string): string {
  return `${TIER_KIND}:${pubkey}:${d}`;
}

/** A tier priced in sats each month. Tiers in other currencies or on other schedules are left out. */
export function parseTier(event: NostrEvent): Tier | null {
  if (event.kind !== TIER_KIND || !HEX.test(event.pubkey)) return null;
  const d = only(event, 'd')?.[1];
  if (!d || d.length > 200 || /[\n\r]/.test(d)) return null;
  const sats = event.tags.filter(tag => tag[0] === 'amount').map(monthlySats).find(value => value !== undefined);
  if (sats === undefined) return null;
  const perks = [
    ...event.tags.filter(tag => tag[0] === 'perk').map(tag => tag[1]),
    ...event.tags.filter(tag => tag[0] === 'perks').flatMap(tag => tag.slice(1)),
  ].map(perk => line(perk, MAX_PERK)).filter(Boolean).slice(0, MAX_PERKS);
  return {
    address: tierAddress(event.pubkey, d), id: event.id, pubkey: event.pubkey, d,
    title: line(only(event, 'title')?.[1], MAX_TITLE),
    about: paragraph(event.content || only(event, 'description')?.[1], MAX_ABOUT),
    perks, sats, createdAt: event.created_at, event,
  };
}

/** The newest version of each tier, cheapest first. */
export function latestTiers(events: readonly NostrEvent[], author?: string): Tier[] {
  const latest = new Map<string, Tier>();
  for (const event of events) {
    if (author && event.pubkey !== author) continue;
    const tier = parseTier(event);
    const known = tier && latest.get(tier.address);
    if (tier && (!known || tier.createdAt > known.createdAt || (tier.createdAt === known.createdAt && tier.id < known.id))) latest.set(tier.address, tier);
  }
  return [...latest.values()].sort((a, b) => a.sats - b.sats || a.address.localeCompare(b.address));
}

export interface TierDraft {
  title: string;
  about: string;
  perks: string[];
  sats: number;
}

export function tierTemplate(draft: TierDraft, createdAt: number) {
  const title = line(draft.title, MAX_TITLE);
  const perks = draft.perks.map(perk => line(perk, MAX_PERK)).filter(Boolean).slice(0, MAX_PERKS);
  if (!Number.isSafeInteger(draft.sats) || draft.sats < MIN_PRICE || draft.sats > MAX_PRICE) throw new RangeError('price');
  return {
    kind: TIER_KIND,
    content: paragraph(draft.about, MAX_ABOUT),
    created_at: createdAt,
    tags: [
      ['d', OWN_TIER_D],
      ...(title ? [['title', title]] : []),
      ['amount', String(draft.sats * 1000), 'msats', 'monthly'],
      ...perks.map(perk => ['perk', perk]),
      ['alt', `Subscription tier${title ? `: ${title}` : ''}, ${draft.sats} sats a month`],
    ],
  };
}

/** Start a subscription to `tier`, keeping a copy of the tier as it is now (its price can change later). */
export function subscribeTemplate(tier: Tier, createdAt: number) {
  const { id, pubkey, created_at, kind, tags, content, sig } = tier.event;
  return {
    kind: SUBSCRIBE_KIND,
    content: '',
    created_at: createdAt,
    tags: [
      ['p', tier.pubkey],
      ['e', tier.id],
      ['a', tier.address],
      ['event', JSON.stringify({ id, pubkey, created_at, kind, tags, content, sig })],
      ['amount', String(tier.sats * 1000), 'msats', 'monthly'],
      ['alt', `Monthly subscription${tier.title ? ` to ${tier.title}` : ''}`],
    ],
  };
}

export function unsubscribeTemplate(subscription: Subscription, createdAt: number) {
  return {
    kind: UNSUBSCRIBE_KIND,
    content: '',
    created_at: createdAt,
    tags: [
      ['p', subscription.creator],
      ['e', subscription.id],
      ['a', subscription.address],
      ['alt', 'Subscription stopped'],
    ],
  };
}

/** The tier copy a subscription carries, if the creator really signed it. */
function signedTier(raw: string | undefined, address: string): Tier | null {
  if (!raw || raw.length > 32_768) return null;
  try {
    const { id, pubkey, created_at, kind, tags, content, sig } = JSON.parse(raw) as NostrEvent;
    const event = { id, pubkey, created_at, kind, tags, content, sig };
    if (typeof sig !== 'string' || !Array.isArray(tags) || !verifyEvent(event)) return null;
    const tier = parseTier(event);
    return tier?.address === address ? tier : null;
  } catch {
    return null;
  }
}

/** The tier as it was when `subscription` started, if its copy checks out. */
export function subscribedTier(subscription: Subscription): Tier | null {
  return signedTier(only(subscription.event, 'event')?.[1], subscription.address);
}

/**
 * A subscription to a monthly tier, at the price it was made at. `tiers` holds the creator's tiers
 * as they are now: a subscription to a tier that is gone counts only with the creator's signed copy,
 * and a copy older than the tier's current version cannot undercut its current price.
 */
export function parseSubscription(event: NostrEvent, tiers: ReadonlyMap<string, Pick<Tier, 'sats' | 'createdAt'>>): Subscription | null {
  if (event.kind !== SUBSCRIBE_KIND || !HEX.test(event.pubkey)) return null;
  const creator = only(event, 'p')?.[1];
  const address = only(event, 'a')?.[1];
  if (!creator || !HEX.test(creator) || creator === event.pubkey || !address?.startsWith(`${TIER_KIND}:${creator}:`)) return null;
  const amount = only(event, 'amount');
  const stated = amount ? monthlySats(amount) ?? 0 : 0;
  const signed = signedTier(only(event, 'event')?.[1], address);
  const current = tiers.get(address);
  if (!signed && !current) return null;
  // A price raised after the subscription started waits for a new subscription.
  const sats = Math.max(stated, signed?.sats ?? 0, current && (!signed || current.createdAt <= event.created_at) ? current.sats : 0);
  if (!(sats >= MIN_PRICE)) return null;
  return { id: event.id, subscriber: event.pubkey, creator, address, sats, createdAt: event.created_at, event };
}

/** A stop counts only from the subscriber, for one of their own subscriptions. */
export function stoppedIds(events: readonly NostrEvent[], subscriptions: readonly Subscription[]): Map<string, number> {
  const owners = new Map(subscriptions.map(sub => [sub.id, sub.subscriber]));
  const stopped = new Map<string, number>();
  for (const event of events) {
    if (event.kind !== UNSUBSCRIBE_KIND) continue;
    const id = only(event, 'e')?.[1];
    if (!id || owners.get(id) !== event.pubkey) continue;
    stopped.set(id, Math.max(stopped.get(id) ?? 0, event.created_at));
  }
  return stopped;
}

/** A zap receipt paying `subscription`, from the creator's own zap service. */
export function receiptPayment(receipt: NostrEvent, subscription: Subscription, issuers: readonly string[]): Payment | null {
  const zap = parseSocialZapReceipt(receipt, subscription.creator, issuers);
  if (!zap?.verified || zap.targetId !== subscription.id) return null;
  return { at: receipt.created_at, sats: zap.sats };
}

/**
 * When the paid time runs out. Each payment of at least its subscription's price adds a period,
 * starting when it was paid or when the time before it ran out, whichever is later (so paying
 * early loses nothing).
 */
export function paidUntil(payments: readonly Payment[]): number {
  let until = 0;
  for (const payment of [...payments].sort((a, b) => a.at - b.at)) until = Math.max(until, payment.at) + PERIOD;
  return until;
}

/** One subscriber of a creator, with every payment of theirs taken together. */
export interface Member {
  subscriber: string;
  creator: string;
  /** Their newest subscription. */
  subscription: Subscription;
  paidUntil: number;
  /** They stopped their newest subscription. */
  stopped: boolean;
}

export function members(subscriptions: readonly Subscription[], payments: ReadonlyMap<string, readonly Payment[]>,
  stopped: ReadonlyMap<string, number>): Member[] {
  const people = new Map<string, Subscription[]>();
  for (const sub of subscriptions) {
    const key = `${sub.subscriber}:${sub.creator}`;
    people.set(key, [...(people.get(key) ?? []), sub]);
  }
  return [...people.values()].map(subs => {
    const newest = subs.reduce((a, b) => b.createdAt > a.createdAt || (b.createdAt === a.createdAt && b.id < a.id) ? b : a);
    // Every subscription's payments count at that subscription's own price.
    const counted = subs.flatMap(sub => (payments.get(sub.id) ?? []).filter(payment => payment.sats >= sub.sats));
    return { subscriber: newest.subscriber, creator: newest.creator, subscription: newest, paidUntil: paidUntil(counted), stopped: stopped.has(newest.id) };
  });
}

/** Paid up now. */
export function isActive(member: Pick<Member, 'paidUntil'>, now: number): boolean {
  return member.paidUntil > now;
}

/** Due for the next payment: still going, and paid time ends within a day (or has ended). */
export function isDue(member: Pick<Member, 'paidUntil' | 'stopped'>, now: number): boolean {
  return !member.stopped && member.paidUntil - now < RENEW_AHEAD;
}

/** A post for subscribers: a kind 1 rumor from a creator naming one of their tiers. */
export function isSubscriberPost(rumor: Rumor): boolean {
  return rumor.kind === 1 && rumor.content.length <= 65_536 &&
    rumor.tags.some(([name, value]) => name === 'a' && typeof value === 'string' && value.startsWith(`${TIER_KIND}:${rumor.pubkey}:`));
}

/** A date for paid time: "Jan 5, 2027". */
export function formatDay(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' });
}
