import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { t } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';
import { isAddress } from '@/lib/social/addresses';

/** What someone is doing now (NIP-38). */
export const USER_STATUS = 30315;
/** Accounts on other networks (NIP-39). */
export const LINKED_ACCOUNTS = 10011;
/** Addresses to pay to, on any network (NIP-A3). */
export const PAYMENT_TARGETS = 10133;

const tagOf = (event: NostrEvent, name: string) => event.tags.find(([key, value]) => key === name && value)?.[1];

export interface UserStatus { text: string; href?: string; emojiTags: string[][] }

export function readStatus(event: NostrEvent | undefined, now: number): UserStatus | undefined {
  const text = event?.content.trim().slice(0, 200);
  if (!event || !text) return undefined;
  // A song without an end would play for ever.
  const ends = Number(tagOf(event, 'expiration')) || (tagOf(event, 'd') === 'music' ? event.created_at + 3600 : Infinity);
  return ends <= now ? undefined : { text, href: sanitizeUrl(tagOf(event, 'r')), emojiTags: event.tags };
}

interface Network {
  name: string;
  /** The account's own page. */
  page: (identity: string) => string | undefined;
  /** Where the proof is. The address is built here, so a proof can never lead to another site. */
  proof: (identity: string, proof: string) => string | undefined;
  /** Reads who and which post from the address of a proof. */
  parse?: RegExp;
}

const NAME = /^[\w.-]{1,100}$/;
const NUMBER = /^\d{1,30}$/;
const MASTODON = /^([a-z0-9-]+(?:\.[a-z0-9-]+)+)\/@([\w.-]+)$/i;
const only = (fine: boolean, url: string) => fine ? url : undefined;

const NETWORKS: Record<string, Network> = {
  github: {
    name: 'GitHub', page: (id) => only(NAME.test(id), `https://github.com/${id}`),
    proof: (id, proof) => only(NAME.test(id) && /^[0-9a-f]{8,64}$/i.test(proof), `https://gist.github.com/${id}/${proof}`),
    parse: /^https:\/\/gist\.github\.com\/([\w-]+)\/([0-9a-f]+)/i,
  },
  twitter: {
    name: 'X', page: (id) => only(NAME.test(id), `https://x.com/${id}`),
    proof: (id, proof) => only(NAME.test(id) && NUMBER.test(proof), `https://x.com/${id}/status/${proof}`),
    parse: /^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(\w+)\/status\/(\d+)/i,
  },
  bluesky: {
    name: 'Bluesky', page: (id) => only(NAME.test(id), `https://bsky.app/profile/${id}`),
    proof: (id, proof) => only(NAME.test(id) && /^[a-z0-9]+$/i.test(proof), `https://bsky.app/profile/${id}/post/${proof}`),
    parse: /^https:\/\/bsky\.app\/profile\/([\w.-]+)\/post\/([a-z0-9]+)/i,
  },
  mastodon: {
    name: 'Mastodon', page: (id) => only(MASTODON.test(id), `https://${id}`),
    proof: (id, proof) => only(MASTODON.test(id) && NUMBER.test(proof), `https://${id}/${proof}`),
    parse: /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+\/@[\w.-]+)\/(\d+)/i,
  },
  // For these two the identity has no page of its own: only the proof does.
  telegram: { name: 'Telegram', page: () => undefined, proof: (_, proof) => only(/^\w{1,64}\/\d+$/.test(proof), `https://t.me/${proof}`) },
  discord: { name: 'Discord', page: () => undefined, proof: (_, proof) => only(/^\d+\/\d+\/\d+$/.test(proof), `https://discord.com/channels/${proof}`) },
};

export interface LinkedAccount {
  network: string;
  identity: string;
  proof: string;
  name: string;
  label: string;
  /** Its proof, or its own page when it has none. */
  href?: string;
  proven: boolean;
}

export function readAccounts(tags: readonly string[][]): LinkedAccount[] {
  const found = new Map<string, LinkedAccount>();
  for (const [name, value = '', proof = ''] of tags) {
    if (name !== 'i') continue;
    const at = value.indexOf(':');
    const network = value.slice(0, at).toLowerCase();
    const identity = value.slice(at + 1);
    const known = Object.hasOwn(NETWORKS, network) ? NETWORKS[network] : undefined;
    if (at < 1 || !known || !identity || found.has(value)) continue;
    const proofUrl = known.proof(identity, proof);
    found.set(value, {
      network, identity, proof, name: known.name, label: network === 'telegram' && proofUrl ? proof.split('/')[0] : identity,
      href: proofUrl ?? known.page(identity), proven: !!proofUrl,
    });
  }
  return [...found.values()].slice(0, 12);
}

/** The `i` tag for the address of a proof, whichever network it is on. */
export function parseProof(address: string): string[] | undefined {
  for (const [network, { parse }] of Object.entries(NETWORKS)) {
    const match = parse?.exec(address.trim());
    if (match) return ['i', `${network}:${match[1].toLowerCase()}`, match[2]];
  }
  return undefined;
}

/** The words NIP-39 asks for; not translated, so any app can find them. */
export const proofText = (pubkey: string): string => `Verifying that I control the following Nostr public key: ${nip19.npubEncode(pubkey)}`;

const PAYMENTS: Record<string, { name: string; link: (address: string) => string }> = {
  bitcoin: { name: 'Bitcoin', link: (address) => `bitcoin:${address}` },
  lightning: { name: 'Lightning', link: (address) => `lightning:${address}` },
  bip352: { name: t('Silent payment'), link: (address) => `bitcoin:?sp=${address}` },
  bip353: { name: t('Bitcoin name'), link: (address) => `payto://bip353/${address}` },
  bitcoincash: { name: 'Bitcoin Cash', link: (address) => `bitcoincash:${address.replace(/^bitcoincash:/, '')}` },
  dogecoin: { name: 'Dogecoin', link: (address) => `dogecoin:${address}` },
  ethereum: { name: 'Ethereum', link: (address) => `ethereum:${address}` },
  litecoin: { name: 'Litecoin', link: (address) => `litecoin:${address}` },
  monero: { name: 'Monero', link: (address) => `monero:${address}` },
  nano: { name: 'Nano', link: (address) => `nano:${address}` },
  solana: { name: 'Solana', link: (address) => `solana:${address}` },
  tron: { name: 'Tron', link: (address) => `tron:${address}` },
  zcash: { name: 'Zcash', link: (address) => `zcash:${address}` },
  cashme: { name: 'Cash App', link: (address) => `https://cash.app/$${address.replace(/^\$/, '')}` },
  paypal: { name: 'PayPal', link: (address) => `https://paypal.me/${address}` },
  revolut: { name: 'Revolut', link: (address) => `https://revolut.me/${address.replace(/^@/, '')}` },
  venmo: { name: 'Venmo', link: (address) => `https://venmo.com/u/${address.replace(/^@/, '')}` },
};
export const PAYMENT_OPTIONS = Object.entries(PAYMENTS).map(([value, { name }]) => ({ value, label: name }));

export interface PaymentTarget { type: string; address: string; name: string; href: string }

/** One way to pay someone, or undefined when the address is not one. */
export function paymentTarget(kind: string, address: string): PaymentTarget | undefined {
  const type = kind.toLowerCase();
  // Nothing that could end one part of a link and begin another.
  if (!/^[a-z0-9-]{1,30}$/.test(type) || !/^[\w.$@:+-]{1,300}$/.test(address) || !isAddress(type, address)) return undefined;
  const known = Object.hasOwn(PAYMENTS, type) ? PAYMENTS[type] : undefined;
  return { type, address, name: known?.name ?? type, href: known?.link(address) ?? `payto://${type}/${address}` };
}

/** One address of each type: the first that is valid. */
export function readPayments(tags: readonly string[][]): PaymentTarget[] {
  const found = new Map<string, PaymentTarget>();
  for (const [name, type = '', address = ''] of tags) {
    const target = name === 'payto' ? paymentTarget(type, address) : undefined;
    if (target && !found.has(target.type)) found.set(target.type, target);
  }
  return [...found.values()].slice(0, 20);
}

/** A line of the "Accept donations" list being edited. */
export interface PaymentDraft { type: string; address: string }

export const badPayment = ({ type, address }: PaymentDraft): boolean => !!address.trim() && !paymentTarget(type, address.trim());

/** The tags of the list as edited: one address of each type. What this app can't read stays as it is. */
export function paymentTags(before: readonly string[][], shown: readonly PaymentTarget[], drafts: readonly PaymentDraft[]): string[][] {
  const written = readPayments(drafts.map(({ type, address }) => ['payto', type, address.trim()]));
  const edited = new Set([...shown, ...written].map(({ type }) => type));
  return [
    ...written.map(({ type, address }) => ['payto', type, address]),
    ...before.filter(([name, type = '']) => name !== 'client' && name !== 'alt' && !(name === 'payto' && edited.has(type.toLowerCase()))),
    ['alt', 'Payment targets'],
  ];
}
