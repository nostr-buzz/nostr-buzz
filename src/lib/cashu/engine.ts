/**
 * The ecash wallet at work: reads the account's NIP-60 events, talks to mints (Cashu), and writes
 * every change back as new events. Loaded only when the wallet is used.
 *
 * Money safety:
 * - Every change runs under one lock per account, across tabs, on a fresh read of the wallet.
 * - Proofs a mint has just handed over are copied (encrypted) to this device before anything is
 *   published, and recovered on the next open if publishing didn't finish.
 * - Before spending at a mint, its proofs are checked there, so proofs another app spent are
 *   cleaned up instead of failing the payment.
 * - A token handed out is kept (encrypted) on this device until its mint says it was claimed, so
 *   it can still be taken back.
 */
import {
  type MeltQuoteBolt11Response,
  type Proof,
  Wallet,
  deserializeProofs,
  getEncodedToken,
  getTokenMetadata,
  serializeProofs,
} from '@cashu/cashu-ts';
import type { NostrEvent, NostrFilter, NostrSigner } from '@nostrify/nostrify';
import type { useNostr } from '@nostrify/react';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools';

import { t } from '@/lib/i18n';
import { type SentEntry, addSent, dropSent, readSent } from '@/lib/cashu/sent';
import {
  CASHU_HISTORY, CASHU_TOKEN, CASHU_WALLET, type HistoryEntry, NUTZAP, NUTZAP_INFO, type Nutzap, type NutzapInfo,
  type PlainProof, type TokenRecord, type WalletInfo, balances, chunks, historyContent, liveTokens, lockKey, lockedTo,
  normalizeMint, nutzapInfoTags, parseHistory, parseNutzap, parseNutzapInfo, parseProof, parseTokenContent,
  parseWalletContent, proofsTotal, redeemedIds, sameMint, tokenContent, uniqueProofs, walletContent, xOnly,
} from '@/lib/cashu/nip60';
import { queryRelays } from '@/lib/social/queryRelays';

type Pool = ReturnType<typeof useNostr>['nostr'];

export interface CashuContext {
  pubkey: string;
  signer: NostrSigner;
  nostr: Pool;
  /** Where the wallet's events are read from. */
  relays: string[];
  /** Where they are written. */
  writeRelays: string[];
  /** Where others should send nutzaps (listed in the 10019 event). */
  inbox: string[];
}

export interface CashuState {
  wallet?: WalletInfo & { pubkey: string };
  info?: NutzapInfo;
  tokens: TokenRecord[];
  history: HistoryEntry[];
  redeemed: string[];
  newestHistory: number;
}

export interface DepositQuote {
  mint: string;
  quote: string;
  request: string;
  amount: number;
  expiry: number;
}

export interface MeltOffer {
  mint: string;
  amount: number;
  fee: number;
  quote: MeltQuoteBolt11Response;
}

const now = () => Math.floor(Date.now() / 1000);

// Proofs move between this app and the Cashu library as plain JSON (amounts as numbers).
const toLib = (proofs: PlainProof[]): Proof[] => deserializeProofs(JSON.stringify(proofs));
const toPlain = (proofs: Proof[]): PlainProof[] => serializeProofs(proofs).flatMap((text) => parseProof(JSON.parse(text)) ?? []);

/* ---------- mints ---------- */

const mints = new Map<string, Promise<Wallet>>();

/** A ready wallet for one mint, its keys loaded once per session. */
export function mintWallet(mint: string): Promise<Wallet> {
  const url = normalizeMint(mint);
  if (!url) return Promise.reject(new Error(t('Only https mints are supported.')));
  let wallet = mints.get(url);
  if (!wallet) {
    wallet = (async () => {
      const next = new Wallet(url, { unit: 'sat' });
      await next.loadMint();
      return next;
    })();
    mints.set(url, wallet);
    wallet.catch(() => mints.delete(url));
  }
  return wallet;
}

/** Whether the mint answers and can lock ecash to a key (needed for nutzaps). */
export async function checkMint(mint: string): Promise<{ name?: string; nutzaps: boolean }> {
  const wallet = await mintWallet(mint);
  const info = wallet.getMintInfo();
  return { name: info.name || undefined, nutzaps: info.isSupported(11).supported && info.isSupported(12).supported };
}

/* ---------- relays and encryption ---------- */

const plain = new Map<string, string | null>();
const NO_NIP44 = "This login can't open the ecash wallet.";

function nip44(ctx: CashuContext) {
  const crypto = ctx.signer.nip44;
  if (!crypto) throw new Error(t(NO_NIP44));
  return crypto;
}

async function decrypt(ctx: CashuContext, event: NostrEvent): Promise<string | undefined> {
  const key = `${ctx.pubkey}:${event.id}`;
  if (plain.has(key)) return plain.get(key) ?? undefined;
  const crypto = nip44(ctx);
  try {
    const text = await crypto.decrypt(ctx.pubkey, event.content);
    plain.set(key, text);
    return text;
  } catch {
    plain.set(key, null);
    return undefined;
  }
}

const encrypt = (ctx: CashuContext, text: string) => nip44(ctx).encrypt(ctx.pubkey, text);

async function sign(ctx: CashuContext, kind: number, content: string, tags: string[][] = []): Promise<NostrEvent> {
  const event = await ctx.signer.signEvent({ kind, content, tags, created_at: now() });
  if (event.pubkey !== ctx.pubkey) throw new Error(t('The signer used another account.'));
  return event;
}

async function publish(ctx: CashuContext, event: NostrEvent, relays = ctx.writeRelays): Promise<void> {
  if (!relays.length) throw new Error(t('Add a relay to write to first.'));
  let last: unknown;
  // One quick second try: a wallet change that isn't saved is a change that didn't happen.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await ctx.nostr.event(event, { relays, signal: AbortSignal.timeout(10_000) });
      return;
    } catch (error) {
      last = error;
    }
  }
  throw last instanceof Error ? last : new Error(t('The relays did not save it.'));
}

/** Run one wallet change at a time for this account, across tabs. */
let queue: Promise<unknown> = Promise.resolve();
function locked<T>(pubkey: string, run: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request(`nostr-buzz:cashu:${pubkey}`, run);
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

async function mapLimit<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const at = index++;
      out[at] = await run(items[at]);
    }
  }));
  return out;
}

const newest = (events: NostrEvent[], kind: number) =>
  events.filter((event) => event.kind === kind).sort((a, b) => b.created_at - a.created_at)[0];

/* ---------- this device's copies ---------- */

const rescueKey = (pubkey: string) => `nostr-buzz:cashu-rescue:${pubkey}`;
const quotesKey = (pubkey: string) => `nostr-buzz:cashu-quotes:${pubkey}`;
const redeemedKey = (pubkey: string) => `nostr-buzz:cashu-redeemed:${pubkey}`;
const outboxKey = (pubkey: string) => `nostr-buzz:cashu-outbox:${pubkey}`;

function readList<T>(key: string): T[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value as T[] : [];
  } catch {
    return [];
  }
}

function writeList<T>(key: string, list: T[]): void {
  try {
    if (list.length) localStorage.setItem(key, JSON.stringify(list));
    else localStorage.removeItem(key);
  } catch {
    // Storage full or blocked: nothing more to do here.
  }
}

interface RescueEntry { id: string; mint: string; data: string; at: number }
interface OutboxEntry { event: NostrEvent; relays: string[] }

/** Keep a copy of new proofs on this device until they are saved to the relays. */
async function keepSafe(ctx: CashuContext, mint: string, proofs: PlainProof[]): Promise<string> {
  const id = crypto.randomUUID();
  if (!proofs.length) return id;
  const data = await encrypt(ctx, JSON.stringify(proofs));
  writeList(rescueKey(ctx.pubkey), [...readList<RescueEntry>(rescueKey(ctx.pubkey)), { id, mint, data, at: now() }]);
  return id;
}

function release(pubkey: string, id: string): void {
  writeList(rescueKey(pubkey), readList<RescueEntry>(rescueKey(pubkey)).filter((entry) => entry.id !== id));
}

export function pendingDeposits(pubkey: string): DepositQuote[] {
  return readList<DepositQuote>(quotesKey(pubkey)).filter((quote) => typeof quote?.quote === 'string' && typeof quote.mint === 'string');
}

function dropDeposit(pubkey: string, quote: string): void {
  writeList(quotesKey(pubkey), pendingDeposits(pubkey).filter((item) => item.quote !== quote));
}

function markRedeemed(pubkey: string, ids: string[]): void {
  writeList(redeemedKey(pubkey), [...new Set([...readList<string>(redeemedKey(pubkey)), ...ids])].slice(-500));
}

const tokenHash = (token: string) => bytesToHex(sha256(utf8ToBytes(token)));
const sentPlainKey = (pubkey: string, id: string) => `${pubkey}:sent:${id}`;

/** Keep a token being handed out on this device until it is claimed. False when it couldn't be kept. */
async function keepSent(ctx: CashuContext, mint: string, token: string, amount: number): Promise<boolean> {
  try {
    const id = crypto.randomUUID();
    const data = await encrypt(ctx, token);
    plain.set(sentPlainKey(ctx.pubkey, id), token);
    return addSent(ctx.pubkey, { id, mint, amount, data, hash: tokenHash(token), at: now() });
  } catch {
    return false;
  }
}

/** `promise`, or a failure after `ms` (only used where the failure is not shown). */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

export interface SentCheck {
  /** The tokens still out, by entry id. */
  tokens: Record<string, string>;
  /** Some mint did not answer: its tokens are checked next time. */
  unchecked: boolean;
}

/**
 * The tokens this device handed out, opened and checked once at their mints: the ones the
 * receiver has claimed are forgotten.
 */
export async function checkSent(ctx: CashuContext): Promise<SentCheck> {
  const entries = readSent(ctx.pubkey);
  if (!entries.length) return { tokens: {}, unchecked: false };
  const cipher = nip44(ctx);
  const tokens = new Map<string, string>();
  let unchecked = false;
  const byMint = new Map<string, SentEntry[]>();
  for (const entry of entries) {
    const key = sentPlainKey(ctx.pubkey, entry.id);
    let token = plain.get(key) ?? undefined;
    if (!token) {
      try {
        token = await cipher.decrypt(ctx.pubkey, entry.data);
        plain.set(key, token);
      } catch {
        unchecked = true;
        continue;
      }
    }
    tokens.set(entry.id, token);
    byMint.set(entry.mint, [...(byMint.get(entry.mint) ?? []), entry]);
  }
  const claimed = new Set<string>();
  await Promise.all([...byMint].map(async ([mint, list]) => {
    try {
      const wallet = await within(mintWallet(mint), 10_000);
      const decoded = list.flatMap((entry) => {
        try {
          return [{ id: entry.id, proofs: wallet.decodeToken(tokens.get(entry.id) ?? '').proofs }];
        } catch {
          return [];
        }
      });
      const { spent } = await within(wallet.groupProofsByState(decoded.flatMap((item) => item.proofs)), 10_000);
      const gone = new Set(spent.map((proof) => proof.secret));
      for (const item of decoded) {
        if (item.proofs.length && item.proofs.every((proof) => gone.has(proof.secret))) claimed.add(item.id);
      }
    } catch {
      unchecked = true;
    }
  }));
  if (claimed.size) dropSent(ctx.pubkey, (entry) => claimed.has(entry.id));
  return { tokens: Object.fromEntries([...tokens].filter(([id]) => !claimed.has(id))), unchecked };
}

/* ---------- reading ---------- */

/** The wallet as the relays have it now. */
export async function load(ctx: CashuContext, signal: AbortSignal = AbortSignal.timeout(15_000)): Promise<CashuState> {
  const me = ctx.pubkey;
  const filters: NostrFilter[] = [
    { kinds: [CASHU_WALLET, NUTZAP_INFO], authors: [me], limit: 6 },
    { kinds: [CASHU_TOKEN], authors: [me], limit: 1000 },
    { kinds: [CASHU_HISTORY], authors: [me], limit: 200 },
    { kinds: [5], authors: [me], '#k': [String(CASHU_TOKEN)], limit: 1000 },
  ];
  const events = (await queryRelays(ctx.nostr, ctx.relays, filters, signal, { grace: 2500, max: 10_000 }))
    .filter((event) => event.pubkey === me && verifyEvent(event));

  const walletEvent = newest(events, CASHU_WALLET);
  const walletText = walletEvent && await decrypt(ctx, walletEvent);
  const info = walletText ? parseWalletContent(walletText) : undefined;
  const wallet = info && { ...info, pubkey: getPublicKey(hexToBytes(info.privkey)) };

  const deleted = events.filter((event) => event.kind === 5).flatMap((event) => event.tags.filter(([name]) => name === 'e').map(([, id]) => id));
  const tokenEvents = events.filter((event) => event.kind === CASHU_TOKEN);
  const tokens = (await mapLimit(tokenEvents, 8, async (event) => {
    const text = await decrypt(ctx, event);
    return text ? parseTokenContent(text, event) : undefined;
  })).flatMap((token) => token ?? []);

  const historyEvents = events.filter((event) => event.kind === CASHU_HISTORY).sort((a, b) => b.created_at - a.created_at);
  const history = (await mapLimit(historyEvents.slice(0, 60), 8, async (event) => parseHistory((await decrypt(ctx, event)) ?? '[]', event)))
    .flatMap((entry) => entry ?? []);

  return {
    wallet,
    info: parseNutzapInfo(newest(events, NUTZAP_INFO)),
    tokens: liveTokens(tokens.sort((a, b) => a.createdAt - b.createdAt), deleted),
    history,
    redeemed: [...new Set([...historyEvents.flatMap(redeemedIds), ...readList<string>(redeemedKey(me))])],
    newestHistory: historyEvents[0]?.created_at ?? 0,
  };
}

/* ---------- writing ---------- */

interface Change {
  mint: string;
  spent: TokenRecord[];
  keep: PlainProof[];
  history?: { direction: 'in' | 'out'; amount: number; redeemed?: Nutzap[] };
}

/** Save a change: new token events first, then the old ones deleted, then a history line. */
async function commit(ctx: CashuContext, state: CashuState, change: Change): Promise<CashuState> {
  const keep = uniqueProofs(change.keep);
  const del = change.spent.map((token) => token.id);
  const created: TokenRecord[] = [];
  for (const proofs of chunks(keep)) {
    const content = tokenContent({ mint: change.mint, unit: 'sat', proofs, del });
    const event = await sign(ctx, CASHU_TOKEN, await encrypt(ctx, content));
    await publish(ctx, event);
    plain.set(`${ctx.pubkey}:${event.id}`, content);
    created.push({ id: event.id, createdAt: event.created_at, mint: change.mint, unit: 'sat', proofs, del });
  }
  if (del.length) {
    // Newer token events name these in `del` too, so a failed delete is cleaned up later.
    await publish(ctx, await sign(ctx, 5, '', [...del.map((id) => ['e', id]), ['k', String(CASHU_TOKEN)]])).catch(() => undefined);
  }
  let { history, redeemed, newestHistory } = state;
  const nutzaps = change.history?.redeemed ?? [];
  if (change.history && (change.history.amount > 0 || nutzaps.length)) {
    const entry = { direction: change.history.direction, amount: change.history.amount, unit: 'sat', created: created.map((token) => token.id), destroyed: del };
    const tags = nutzaps.flatMap((zap) => [['e', zap.id, '', 'redeemed'], ['p', zap.sender]]);
    try {
      const content = historyContent(entry);
      const event = await sign(ctx, CASHU_HISTORY, await encrypt(ctx, content), tags);
      await publish(ctx, event);
      plain.set(`${ctx.pubkey}:${event.id}`, content);
      const parsed = parseHistory(content, event);
      if (parsed) history = [parsed, ...history];
      newestHistory = Math.max(newestHistory, event.created_at);
    } catch {
      // The history is for reading only; the money is already saved.
    }
    redeemed = [...redeemed, ...nutzaps.map((zap) => zap.id)];
  }
  const spent = new Set(del);
  return { ...state, tokens: [...state.tokens.filter((token) => !spent.has(token.id)), ...created], history, redeemed, newestHistory };
}

/**
 * Finish what a closed tab or a relay outage left half done: proofs kept on this device are added
 * back if the mint still honours them, and nutzaps not yet delivered are sent again.
 */
async function recover(ctx: CashuContext, state: CashuState): Promise<CashuState> {
  for (const entry of readList<RescueEntry>(rescueKey(ctx.pubkey))) {
    try {
      const text = await nip44(ctx).decrypt(ctx.pubkey, entry.data);
      const value: unknown = JSON.parse(text);
      const proofs = Array.isArray(value) ? value.flatMap((item) => parseProof(item) ?? []) : [];
      const mint = normalizeMint(entry.mint);
      const known = new Set(state.tokens.flatMap((token) => token.proofs.map((proof) => proof.secret)));
      const fresh = proofs.filter((proof) => !known.has(proof.secret));
      if (mint && fresh.length) {
        const wallet = await mintWallet(mint);
        const { unspent, pending } = await wallet.groupProofsByState(toLib(fresh));
        const back = toPlain([...unspent, ...pending]);
        if (back.length) state = await commit(ctx, state, { mint, spent: [], keep: back });
      }
      release(ctx.pubkey, entry.id);
    } catch {
      // The mint or relays are away: tried again next time.
    }
  }
  const outbox = readList<OutboxEntry>(outboxKey(ctx.pubkey));
  if (outbox.length) {
    const left: OutboxEntry[] = [];
    for (const entry of outbox) {
      if (!entry?.event || !verifyEvent(entry.event)) continue;
      await publish(ctx, entry.event, entry.relays).catch(() => left.push(entry));
    }
    writeList(outboxKey(ctx.pubkey), left);
  }
  return state;
}

/** Open the wallet: read it, and finish anything a closed tab left half done. */
export function open(ctx: CashuContext): Promise<CashuState> {
  return locked(ctx.pubkey, async () => recover(ctx, await load(ctx)));
}

interface Spend {
  state: CashuState;
  wallet: Wallet;
  tokens: TokenRecord[];
  proofs: PlainProof[];
  /** Proofs the mint holds for a payment in flight: kept, never spent. */
  held: PlainProof[];
}

/** Everything spendable at one mint, checked there first. */
async function spendable(ctx: CashuContext, state: CashuState, mint: string): Promise<Spend> {
  const wallet = await mintWallet(mint);
  const tokens = state.tokens.filter((token) => token.mint === mint && token.unit === 'sat');
  const proofs = uniqueProofs(tokens.flatMap((token) => token.proofs));
  if (!proofs.length) return { state, wallet, tokens, proofs, held: [] };
  const { unspent, pending, spent } = await wallet.groupProofsByState(toLib(proofs));
  const free = toPlain(unspent);
  const held = toPlain(pending);
  if (!spent.length) return { state, wallet, tokens, proofs: free, held };
  // Spent elsewhere (another app, an old copy): rewrite the mint's tokens without them.
  const next = await commit(ctx, state, { mint, spent: tokens, keep: [...free, ...held] });
  return { state: next, wallet, tokens: next.tokens.filter((token) => token.mint === mint && token.unit === 'sat'), proofs: free, held };
}

/** The mint with the most sats that holds at least `amount`, among `allowed` when given. */
function pickMint(state: CashuState, amount: number, allowed?: string[]): string | undefined {
  return [...balances(state.tokens)]
    .filter(([mint, sats]) => sats >= amount && (!allowed || allowed.some((other) => sameMint(other, mint))))
    .sort((a, b) => b[1] - a[1])[0]?.[0];
}

/* ---------- actions ---------- */

/** A new wallet: its own key for nutzaps, the chosen mints, and where to send nutzaps. */
export function createWallet(ctx: CashuContext, chosen: string[]): Promise<CashuState> {
  return locked(ctx.pubkey, async () => {
    const state = await load(ctx);
    if (state.wallet) return state;
    const list = [...new Set(chosen.flatMap((mint) => normalizeMint(mint) ?? []))];
    if (!list.length) throw new Error(t('Choose at least one mint.'));
    const secret = generateSecretKey();
    const wallet = { privkey: bytesToHex(secret), mints: list };
    await publish(ctx, await sign(ctx, CASHU_WALLET, await encrypt(ctx, walletContent(wallet))));
    const info: NutzapInfo = { relays: ctx.inbox.slice(0, 4), mints: list, pubkey: getPublicKey(secret) };
    await publish(ctx, await sign(ctx, NUTZAP_INFO, '', nutzapInfoTags(info)));
    return { ...state, wallet: { ...wallet, pubkey: info.pubkey }, info };
  });
}

/** Change the wallet's mints, and the nutzap info so people send to them. */
export function saveMints(ctx: CashuContext, chosen: string[]): Promise<CashuState> {
  return locked(ctx.pubkey, async () => {
    const state = await load(ctx);
    if (!state.wallet) throw new Error(t('No ecash wallet yet.'));
    const list = [...new Set(chosen.flatMap((mint) => normalizeMint(mint) ?? []))];
    if (!list.length) throw new Error(t('Choose at least one mint.'));
    const wallet = { privkey: state.wallet.privkey, mints: list };
    await publish(ctx, await sign(ctx, CASHU_WALLET, await encrypt(ctx, walletContent(wallet))));
    const info: NutzapInfo = { relays: state.info?.relays.length ? state.info.relays : ctx.inbox.slice(0, 4), mints: list, pubkey: state.wallet.pubkey };
    await publish(ctx, await sign(ctx, NUTZAP_INFO, '', nutzapInfoTags(info)));
    return { ...state, wallet: { ...wallet, pubkey: state.wallet.pubkey }, info };
  });
}

/** Ask a mint for a Lightning invoice that adds `amount` sats. Kept on this device until paid. */
export async function deposit(ctx: CashuContext, mint: string, amount: number): Promise<DepositQuote> {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(t('Enter an amount.'));
  const url = normalizeMint(mint);
  if (!url) throw new Error(t('Only https mints are supported.'));
  const wallet = await mintWallet(url);
  const quote = await wallet.createMintQuoteBolt11(amount);
  const item: DepositQuote = { mint: url, quote: quote.quote, request: quote.request, amount, expiry: quote.expiry ?? now() + 3600 };
  writeList(quotesKey(ctx.pubkey), [...pendingDeposits(ctx.pubkey), item]);
  return item;
}

export type DepositStatus = { status: 'waiting' | 'expired' } | { status: 'issued'; amount: number; state?: CashuState };

/** Once the invoice is paid, take the ecash from the mint and save it. */
export async function claimDeposit(ctx: CashuContext, quote: DepositQuote): Promise<DepositStatus> {
  const mint = normalizeMint(quote.mint);
  if (!mint) {
    dropDeposit(ctx.pubkey, quote.quote);
    return { status: 'expired' };
  }
  const wallet = await mintWallet(mint);
  const checked = await wallet.checkMintQuoteBolt11(quote.quote);
  if (checked.state === 'ISSUED') {
    dropDeposit(ctx.pubkey, quote.quote);
    return { status: 'issued', amount: quote.amount };
  }
  if (checked.state !== 'PAID') {
    if (quote.expiry && quote.expiry < now()) {
      dropDeposit(ctx.pubkey, quote.quote);
      return { status: 'expired' };
    }
    return { status: 'waiting' };
  }
  return locked(ctx.pubkey, async (): Promise<DepositStatus> => {
    // Another tab may have taken it while this one waited for the lock.
    const again = await wallet.checkMintQuoteBolt11(quote.quote);
    if (again.state === 'ISSUED') {
      dropDeposit(ctx.pubkey, quote.quote);
      return { status: 'issued', amount: quote.amount };
    }
    if (again.state !== 'PAID') return { status: 'waiting' };
    const proofs = toPlain(await wallet.mintProofsBolt11(quote.amount, quote.quote));
    const safe = await keepSafe(ctx, mint, proofs);
    dropDeposit(ctx.pubkey, quote.quote);
    const state = await commit(ctx, await load(ctx), { mint, spent: [], keep: proofs, history: { direction: 'in', amount: proofsTotal(proofs) } });
    release(ctx.pubkey, safe);
    return { status: 'issued', amount: proofsTotal(proofs), state };
  });
}

/** What paying a Lightning invoice from ecash costs, at a mint that holds enough. */
export async function quotePayment(state: CashuState, invoice: string): Promise<MeltOffer> {
  const request = invoice.trim().replace(/^lightning:/i, '');
  let lastError: unknown;
  const sorted = [...balances(state.tokens)].sort((a, b) => b[1] - a[1]).filter(([, sats]) => sats > 0);
  for (const [mint, sats] of sorted) {
    try {
      const wallet = await mintWallet(mint);
      const quote = await wallet.createMeltQuoteBolt11(request);
      const amount = quote.amount.toNumber();
      const fee = quote.fee_reserve.toNumber();
      if (amount + fee <= sats) return { mint, amount, fee, quote };
      lastError = new Error(t('Not enough ecash for this payment.'));
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(t('Not enough ecash for this payment.'));
}

export interface PayResult { state: CashuState; spent: number; pending: boolean }

/** Pay a quoted invoice. The proofs are saved again whatever happens, so none are lost. */
export function pay(ctx: CashuContext, offer: MeltOffer): Promise<PayResult> {
  return locked(ctx.pubkey, async () => {
    const spend = await spendable(ctx, await recover(ctx, await load(ctx)), offer.mint);
    const need = offer.amount + offer.fee;
    const before = proofsTotal(spend.proofs);
    if (before < need) throw new Error(t('Not enough ecash for this payment.'));
    const { keep, send } = await spend.wallet.send(need, toLib(spend.proofs), { includeFees: true });
    const kept = toPlain(keep);
    const sent = toPlain(send);
    const safe = await keepSafe(ctx, offer.mint, [...kept, ...sent, ...spend.held]);
    let change: PlainProof[] = [];
    let outcome: 'paid' | 'pending' | 'failed';
    let failure: unknown;
    try {
      const result = await spend.wallet.meltProofsBolt11(offer.quote, send);
      change = toPlain(result.change);
      outcome = result.quote.state === 'PAID' ? 'paid' : result.quote.state === 'PENDING' ? 'pending' : 'failed';
    } catch (error) {
      failure = error;
      const checked = await spend.wallet.checkMeltQuoteBolt11(offer.quote.quote).catch(() => undefined);
      outcome = checked?.state === 'PAID' ? 'paid' : checked?.state === 'PENDING' ? 'pending' : 'failed';
    }
    if (outcome === 'paid') {
      const spent = before - proofsTotal(kept) - proofsTotal(change);
      const state = await commit(ctx, spend.state, {
        mint: offer.mint, spent: spend.tokens, keep: [...kept, ...change, ...spend.held], history: { direction: 'out', amount: spent },
      });
      release(ctx.pubkey, safe);
      return { state, spent, pending: false };
    }
    // Not paid, or not yet: every proof stays in the wallet. Ones the payment used show as
    // spent at the next check.
    const state = await commit(ctx, spend.state, { mint: offer.mint, spent: spend.tokens, keep: [...kept, ...sent, ...spend.held] });
    release(ctx.pubkey, safe);
    if (outcome === 'pending') return { state, spent: need, pending: true };
    throw failure instanceof Error ? failure : new Error(t('The mint could not pay.'));
  });
}

/**
 * Take `amount` out as a Cashu token to hand to someone. The token is kept on this device until it
 * is claimed (`saved`), so it can be taken back later.
 */
export function sendToken(ctx: CashuContext, amount: number): Promise<{ state: CashuState; token: string; amount: number; mint: string; saved: boolean }> {
  return locked(ctx.pubkey, async () => {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(t('Enter an amount.'));
    const loaded = await recover(ctx, await load(ctx));
    const mint = pickMint(loaded, amount);
    if (!mint) throw new Error(t('Not enough ecash at one mint.'));
    const spend = await spendable(ctx, loaded, mint);
    const before = proofsTotal(spend.proofs);
    if (before < amount) throw new Error(t('Not enough ecash at one mint.'));
    const { keep, send } = await spend.wallet.send(amount, toLib(spend.proofs), { includeFees: true });
    const kept = toPlain(keep);
    const token = getEncodedToken({ mint: spend.wallet.mint.mintUrl, proofs: send, unit: 'sat' });
    const sent = proofsTotal(toPlain(send));
    // The token is the only copy of these sats: kept before anything else can fail.
    const saved = await keepSent(ctx, mint, token, sent);
    const safe = await keepSafe(ctx, mint, [...kept, ...spend.held]);
    const state = await commit(ctx, spend.state, { mint, spent: spend.tokens, keep: [...kept, ...spend.held], history: { direction: 'out', amount: before - proofsTotal(kept) } });
    release(ctx.pubkey, safe);
    return { state, token, amount: sent, mint, saved };
  });
}

const tokenText = (text: string) => text.trim().replace(/^(web\+)?cashu:(\/\/)?/i, '');

/** What a pasted token holds, read without asking the mint. */
export function readToken(text: string): { mint: string; amount: number; unit: string } {
  let meta: ReturnType<typeof getTokenMetadata>;
  try {
    meta = getTokenMetadata(tokenText(text));
  } catch {
    throw new Error(t('This is not a Cashu token.'));
  }
  const mint = normalizeMint(meta.mint);
  if (!mint) throw new Error(t('Only https mints are supported.'));
  return { mint, amount: meta.amount.toNumber(), unit: meta.unit || 'sat' };
}

/** Swap a pasted token into the wallet. A new mint is added to the wallet's list. */
export function receiveToken(ctx: CashuContext, text: string): Promise<{ state: CashuState; amount: number }> {
  return locked(ctx.pubkey, async () => {
    const token = tokenText(text);
    const { mint, unit } = readToken(token);
    if (unit !== 'sat') throw new Error(t('Only sat tokens are supported.'));
    let state = await recover(ctx, await load(ctx));
    const owner = state.wallet;
    if (!owner) throw new Error(t('No ecash wallet yet.'));
    const wallet = await mintWallet(mint);
    const decoded = wallet.decodeToken(token);
    const locks = new Set(decoded.proofs.flatMap((proof) => lockedTo(proof) ?? []));
    if ([...locks].some((key) => key !== xOnly(owner.pubkey))) throw new Error(t('This ecash is locked to someone else.'));
    const proofs = toPlain(await wallet.receive(token, locks.size ? { privkey: owner.privkey } : undefined));
    const safe = await keepSafe(ctx, mint, proofs);
    // A token this device handed out is back: no longer waiting to be claimed.
    const hash = tokenHash(token);
    dropSent(ctx.pubkey, (entry) => entry.hash === hash);
    state = await commit(ctx, state, { mint, spent: [], keep: proofs, history: { direction: 'in', amount: proofsTotal(proofs) } });
    release(ctx.pubkey, safe);
    if (!owner.mints.includes(mint)) {
      // Listed in the wallet so other apps show these sats too (not announced for nutzaps).
      const listed = { privkey: owner.privkey, mints: [...owner.mints, mint] };
      await publish(ctx, await sign(ctx, CASHU_WALLET, await encrypt(ctx, walletContent(listed)))).catch(() => undefined);
      state = { ...state, wallet: { ...owner, mints: listed.mints } };
    }
    return { state, amount: proofsTotal(proofs) };
  });
}

/** Swap nutzaps sent to this account into the wallet. Returns the sats received. */
export function redeemNutzaps(ctx: CashuContext): Promise<{ state: CashuState; received: number }> {
  return locked(ctx.pubkey, async () => {
    let state = await recover(ctx, await load(ctx));
    const { wallet, info } = state;
    if (!wallet || !info) return { state, received: 0 };
    const since = state.newestHistory ? state.newestHistory - 3 * 86_400 : undefined;
    const events = await queryRelays(ctx.nostr, [...new Set([...info.relays, ...ctx.relays])],
      [{ kinds: [NUTZAP], '#p': [ctx.pubkey], '#u': info.mints, ...(since ? { since } : {}), limit: 200 }], AbortSignal.timeout(12_000));
    const done = new Set(state.redeemed);
    const me = xOnly(wallet.pubkey);
    let received = 0;
    for (const event of events.sort((a, b) => a.created_at - b.created_at)) {
      if (done.has(event.id) || !verifyEvent(event)) continue;
      done.add(event.id);
      const zap = parseNutzap(event, ctx.pubkey);
      const mint = zap && normalizeMint(zap.mint);
      if (!zap || !mint || zap.unit !== 'sat' || !info.mints.some((other) => sameMint(other, mint))) continue;
      // Only ecash locked to this wallet's key is ours to take.
      if (zap.proofs.some((proof) => lockedTo(proof) !== me)) continue;
      try {
        const at = await mintWallet(mint);
        const proofs = toPlain(await at.receive(toLib(zap.proofs), { privkey: wallet.privkey }));
        const safe = await keepSafe(ctx, mint, proofs);
        state = await commit(ctx, state, { mint, spent: [], keep: proofs, history: { direction: 'in', amount: proofsTotal(proofs), redeemed: [zap] } });
        release(ctx.pubkey, safe);
        markRedeemed(ctx.pubkey, [zap.id]);
        received += proofsTotal(proofs);
      } catch (error) {
        // Already taken (by another app on this account): never tried again.
        if (error instanceof Error && /spent|already/i.test(error.message)) markRedeemed(ctx.pubkey, [zap.id]);
      }
    }
    return { state, received };
  });
}

/** Where `pubkey` takes nutzaps, from their 10019 event. */
export async function nutzapInfoOf(nostr: Pool, relays: string[], pubkey: string, signal: AbortSignal): Promise<NutzapInfo | undefined> {
  const events = await queryRelays(nostr, relays, [{ kinds: [NUTZAP_INFO], authors: [pubkey], limit: 3 }], signal, { grace: 1200, max: 6000 });
  return parseNutzapInfo(newest(events.filter((event) => event.pubkey === pubkey && verifyEvent(event)), NUTZAP_INFO));
}

export interface NutzapResult { state: CashuState; event: NostrEvent; delivered: boolean }

/** Pay `amount` to someone in ecash locked to their key (a nutzap), for a post or not. */
export function nutzap(ctx: CashuContext, options: {
  recipient: string; info: NutzapInfo; amount: number; comment: string; target?: NostrEvent; relays: string[];
}): Promise<NutzapResult> {
  return locked(ctx.pubkey, async () => {
    const { recipient, info, amount, comment, target } = options;
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(t('Enter an amount.'));
    const loaded = await recover(ctx, await load(ctx));
    const mint = pickMint(loaded, amount, info.mints);
    // Their mint exactly as they wrote it, so their app finds the nutzap.
    const named = mint && info.mints.find((other) => sameMint(other, mint));
    if (!mint || !named) throw new Error(t('Not enough ecash at a mint they accept.'));
    const spend = await spendable(ctx, loaded, mint);
    const before = proofsTotal(spend.proofs);
    if (before < amount) throw new Error(t('Not enough ecash at a mint they accept.'));
    const { keep, send } = await spend.wallet.ops.send(amount, toLib(spend.proofs)).asP2PK({ pubkey: lockKey(info.pubkey) }).includeFees(true).run();
    const kept = toPlain(keep);
    const safe = await keepSafe(ctx, mint, [...kept, ...spend.held]);
    const tags = [
      ...serializeProofs(send).map((proof) => ['proof', proof]),
      ['unit', 'sat'],
      ['u', named],
      ['p', recipient],
      ...(target ? [['e', target.id, options.relays[0] ?? ''], ['k', String(target.kind)]] : []),
    ];
    const event = await sign(ctx, NUTZAP, comment.slice(0, 500), tags);
    const state = await commit(ctx, spend.state, { mint, spent: spend.tokens, keep: [...kept, ...spend.held], history: { direction: 'out', amount: before - proofsTotal(kept) } });
    release(ctx.pubkey, safe);
    const relays = [...new Set([...info.relays, ...options.relays, ...ctx.writeRelays])].slice(0, 12);
    try {
      await publish(ctx, event, relays);
      return { state, event, delivered: true };
    } catch {
      // The ecash is already theirs: kept here and sent again when the wallet next opens.
      writeList(outboxKey(ctx.pubkey), [...readList<OutboxEntry>(outboxKey(ctx.pubkey)), { event, relays }]);
      return { state, event, delivered: false };
    }
  });
}

/** Check every proof at its mint and drop the spent ones. */
export function tidy(ctx: CashuContext): Promise<CashuState> {
  return locked(ctx.pubkey, async () => {
    let state = await recover(ctx, await load(ctx));
    for (const mint of new Set(state.tokens.filter((token) => token.unit === 'sat').map((token) => token.mint))) {
      try {
        state = (await spendable(ctx, state, mint)).state;
      } catch {
        // A mint that is away is checked next time.
      }
    }
    return state;
  });
}
