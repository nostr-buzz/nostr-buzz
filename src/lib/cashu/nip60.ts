/**
 * Ecash (Cashu) wallets kept on Nostr relays (NIP-60) and zaps paid in ecash (NIP-61).
 *
 * Pure parsing and building of the events, with no mint access, so the rest of the app can read
 * them without loading the Cashu library. Amounts are whole sats; other units are kept but not
 * counted or spent.
 */
import type { NostrEvent } from '@nostrify/nostrify';

export const CASHU_WALLET = 17375;
export const CASHU_TOKEN = 7375;
export const CASHU_HISTORY = 7376;
export const NUTZAP_INFO = 10019;
export const NUTZAP = 9321;

/** Mints offered when a wallet is made. Both sign P2PK locks (NUT-11) and DLEQ proofs (NUT-12). */
export const DEFAULT_MINTS = ['https://mint.minibits.cash/Bitcoin', 'https://mint.coinos.io'];

/** Proofs per token event, so no event grows past what relays accept. */
export const PROOFS_PER_EVENT = 100;

export interface PlainProof {
  id: string;
  amount: number;
  secret: string;
  C: string;
  [field: string]: unknown;
}

export interface WalletInfo {
  privkey: string;
  mints: string[];
}

export interface TokenRecord {
  /** The 7375 event id. */
  id: string;
  createdAt: number;
  mint: string;
  unit: string;
  proofs: PlainProof[];
  del: string[];
}

export interface HistoryEntry {
  id: string;
  createdAt: number;
  direction: 'in' | 'out';
  amount: number;
  unit: string;
  created: string[];
  destroyed: string[];
  redeemed: string[];
  /** Who sent a redeemed nutzap. */
  sender?: string;
}

export interface NutzapInfo {
  relays: string[];
  /** As written in the event: a nutzap names its mint exactly so. */
  mints: string[];
  /** The P2PK key nutzaps are locked to (x-only or compressed hex). */
  pubkey: string;
}

export interface Nutzap {
  id: string;
  sender: string;
  createdAt: number;
  /** The `u` tag, exactly as sent. */
  mint: string;
  unit: string;
  proofs: PlainProof[];
  amount: number;
  comment: string;
  /** The post it was sent for. */
  target?: string;
}

const HEX64 = /^[0-9a-f]{64}$/;

/** A mint address made comparable: https only, lowercase host, no trailing slash. */
export function normalizeMint(value: string | undefined): string | undefined {
  if (!value || typeof value !== 'string') return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return undefined;
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return undefined;
  }
}

export function sameMint(a: string, b: string): boolean {
  const left = normalizeMint(a);
  return !!left && left === normalizeMint(b);
}

export function mintHost(mint: string): string {
  try {
    const url = new URL(mint);
    return url.host + url.pathname.replace(/\/+$/, '');
  } catch {
    return mint;
  }
}

export function parseProof(value: unknown): PlainProof | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const proof = value as Record<string, unknown>;
  const amount = typeof proof.amount === 'string' && /^\d+$/.test(proof.amount) ? Number(proof.amount) : proof.amount;
  if (typeof proof.id !== 'string' || typeof proof.secret !== 'string' || typeof proof.C !== 'string') return undefined;
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) return undefined;
  return { ...proof, id: proof.id, amount, secret: proof.secret, C: proof.C };
}

export function proofsTotal(proofs: Pick<PlainProof, 'amount'>[]): number {
  return proofs.reduce((sum, proof) => sum + proof.amount, 0);
}

/** One copy of each proof (the same proof can sit in two token events after a race). */
export function uniqueProofs(proofs: PlainProof[]): PlainProof[] {
  const seen = new Set<string>();
  return proofs.filter((proof) => (seen.has(proof.secret) ? false : (seen.add(proof.secret), true)));
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function stringTags(value: unknown): string[][] {
  return Array.isArray(value) ? value.filter((tag): tag is string[] => Array.isArray(tag) && tag.every((part) => typeof part === 'string')) : [];
}

/** The decrypted content of a 17375 wallet event. */
export function parseWalletContent(text: string): WalletInfo | undefined {
  const tags = stringTags(parseJson(text));
  const privkey = tags.find(([name]) => name === 'privkey')?.[1]?.toLowerCase();
  const mints = [...new Set(tags.filter(([name]) => name === 'mint').flatMap(([, url]) => normalizeMint(url) ?? []))];
  return privkey && HEX64.test(privkey) ? { privkey, mints } : undefined;
}

export function walletContent(info: WalletInfo): string {
  return JSON.stringify([['privkey', info.privkey], ...info.mints.map((mint) => ['mint', mint])]);
}

/** The decrypted content of a 7375 token event. */
export function parseTokenContent(text: string, event: Pick<NostrEvent, 'id' | 'created_at'>): TokenRecord | undefined {
  const value = parseJson(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const content = value as Record<string, unknown>;
  const mint = normalizeMint(typeof content.mint === 'string' ? content.mint : undefined);
  if (!mint || !Array.isArray(content.proofs)) return undefined;
  const proofs = content.proofs.map(parseProof);
  // A token with a proof this app can't read is left as it is, never rewritten without it.
  if (!proofs.length || proofs.some((proof) => !proof)) return undefined;
  return {
    id: event.id,
    createdAt: event.created_at,
    mint,
    unit: typeof content.unit === 'string' && content.unit ? content.unit : 'sat',
    proofs: proofs as PlainProof[],
    del: Array.isArray(content.del) ? content.del.filter((id): id is string => typeof id === 'string' && HEX64.test(id)) : [],
  };
}

export function tokenContent(token: Pick<TokenRecord, 'mint' | 'unit' | 'proofs' | 'del'>): string {
  return JSON.stringify({ mint: token.mint, unit: token.unit, proofs: token.proofs, ...(token.del.length ? { del: token.del } : {}) });
}

/** A 7376 history event: its decrypted content plus the tags left public (redeemed nutzaps). */
export function parseHistory(text: string, event: NostrEvent): HistoryEntry | undefined {
  const tags = [...stringTags(parseJson(text)), ...event.tags];
  const direction = tags.find(([name]) => name === 'direction')?.[1];
  const amount = Number(tags.find(([name]) => name === 'amount')?.[1]);
  if ((direction !== 'in' && direction !== 'out') || !Number.isSafeInteger(amount) || amount < 0) return undefined;
  const marked = (marker: string) => [...new Set(tags.filter(([name, id, , mark]) => name === 'e' && mark === marker && HEX64.test(id ?? '')).map(([, id]) => id))];
  const sender = event.tags.find(([name, value]) => name === 'p' && HEX64.test(value ?? ''))?.[1];
  return {
    id: event.id,
    createdAt: event.created_at,
    direction,
    amount,
    unit: tags.find(([name]) => name === 'unit')?.[1] || 'sat',
    created: marked('created'),
    destroyed: marked('destroyed'),
    redeemed: marked('redeemed'),
    sender,
  };
}

/** Nutzaps a history event marks as redeemed, read without decrypting it. */
export function redeemedIds(event: NostrEvent): string[] {
  return event.tags.filter(([name, id, , mark]) => name === 'e' && mark === 'redeemed' && HEX64.test(id ?? '')).map(([, id]) => id);
}

export function historyContent(entry: Pick<HistoryEntry, 'direction' | 'amount' | 'unit' | 'created' | 'destroyed'>): string {
  return JSON.stringify([
    ['direction', entry.direction],
    ['amount', String(entry.amount)],
    ['unit', entry.unit],
    ...entry.destroyed.map((id) => ['e', id, '', 'destroyed']),
    ...entry.created.map((id) => ['e', id, '', 'created']),
  ]);
}

/** Token events still standing: not deleted (NIP-09) and not replaced by a newer one (`del`). */
export function liveTokens(tokens: TokenRecord[], deleted: Iterable<string>): TokenRecord[] {
  const gone = new Set(deleted);
  for (const token of tokens) for (const id of token.del) gone.add(id);
  const seen = new Set<string>();
  return tokens.filter((token) => !gone.has(token.id) && (seen.has(token.id) ? false : (seen.add(token.id), true)));
}

/** Spendable sats per mint (sat tokens only, each proof once). */
export function balances(tokens: TokenRecord[]): Map<string, number> {
  const byMint = new Map<string, PlainProof[]>();
  for (const token of tokens) {
    if (token.unit !== 'sat') continue;
    byMint.set(token.mint, [...(byMint.get(token.mint) ?? []), ...token.proofs]);
  }
  return new Map([...byMint].map(([mint, proofs]) => [mint, proofsTotal(uniqueProofs(proofs))]));
}

export function totalBalance(tokens: TokenRecord[]): number {
  let sum = 0;
  for (const value of balances(tokens).values()) sum += value;
  return sum;
}

/** The P2PK key a proof is locked to (x-only hex), if it is locked. */
export function lockedTo(proof: Pick<PlainProof, 'secret'>): string | undefined {
  const secret = parseJson(proof.secret);
  if (!Array.isArray(secret) || secret[0] !== 'P2PK' || !secret[1] || typeof secret[1] !== 'object') return undefined;
  const data = (secret[1] as Record<string, unknown>).data;
  if (typeof data !== 'string') return undefined;
  const key = data.toLowerCase();
  if (/^0[23][0-9a-f]{64}$/.test(key)) return key.slice(2);
  return HEX64.test(key) ? key : undefined;
}

/** The key to lock a nutzap to: NIP-61 asks for the "02" prefix on an x-only key. */
export function lockKey(pubkey: string): string {
  const key = pubkey.toLowerCase();
  return HEX64.test(key) ? `02${key}` : key;
}

export function xOnly(pubkey: string): string {
  const key = pubkey.toLowerCase();
  return /^0[23][0-9a-f]{64}$/.test(key) ? key.slice(2) : key;
}

export function parseNutzapInfo(event: NostrEvent | undefined): NutzapInfo | undefined {
  if (!event || event.kind !== NUTZAP_INFO) return undefined;
  const pubkey = event.tags.find(([name]) => name === 'pubkey')?.[1]?.toLowerCase();
  if (!pubkey || !(HEX64.test(pubkey) || /^0[23][0-9a-f]{64}$/.test(pubkey))) return undefined;
  const mints = [...new Set(event.tags
    .filter(([name, url, ...units]) => name === 'mint' && !!normalizeMint(url) && (!units.length || units.includes('sat')))
    .map(([, url]) => url))];
  const relays = [...new Set(event.tags.filter(([name, url]) => name === 'relay' && /^wss:\/\//.test(url ?? '')).map(([, url]) => url))];
  return mints.length ? { relays, mints, pubkey } : undefined;
}

export function nutzapInfoTags(info: NutzapInfo): string[][] {
  return [
    ...info.relays.map((relay) => ['relay', relay]),
    ...info.mints.map((mint) => ['mint', mint, 'sat']),
    ['pubkey', info.pubkey],
  ];
}

/** A nutzap sent to `me`, with its proofs, or undefined when it isn't one. */
export function parseNutzap(event: NostrEvent, me: string): Nutzap | undefined {
  if (event.kind !== NUTZAP || !event.tags.some(([name, value]) => name === 'p' && value === me)) return undefined;
  const mint = event.tags.find(([name]) => name === 'u')?.[1];
  if (!mint || !normalizeMint(mint)) return undefined;
  const unit = event.tags.find(([name]) => name === 'unit')?.[1] || 'sat';
  const proofs = event.tags.filter(([name]) => name === 'proof').map(([, json]) => parseProof(parseJson(json ?? '')));
  if (!proofs.length || proofs.some((proof) => !proof)) return undefined;
  const list = uniqueProofs(proofs as PlainProof[]);
  return {
    id: event.id,
    sender: event.pubkey,
    createdAt: event.created_at,
    mint,
    unit,
    proofs: list,
    amount: proofsTotal(list),
    comment: event.content.slice(0, 500),
    target: event.tags.find(([name, value]) => name === 'e' && HEX64.test(value ?? ''))?.[1],
  };
}

/** Split proofs into groups small enough for one event each. */
export function chunks<T>(items: T[], size = PROOFS_PER_EVENT): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}
