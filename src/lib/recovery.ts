import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64 } from '@scure/base';
import { generateSecretKey, getPublicKey, nip19, nip44 } from 'nostr-tools';
import { z } from 'zod';

import { APP_RELAYS } from '@/lib/appRelays';
import { createRumor, sealRumor, unwrapGiftWrap, wrapSeal } from '@/lib/dm/nip17';
import { DISCOVERY_RELAYS, uniqueRelays } from '@/lib/dm/relays';
import { DM_KIND } from '@/lib/dm/types';

/**
 * Getting a lost key back with the help of friends (see NIP.md, "Recovery with friends").
 *
 * The key is split into pieces (Shamir): any `need` of them make the key, fewer say nothing about
 * it. The account publishes one event with every piece, each encrypted to the friend it is for, so
 * friends have nothing to keep. Who they are, and how many, is not told.
 */

export const RECOVERY_KIND = 30078;
export const RECOVERY_D = 'nostr.buzz/recovery';
export const MIN_FRIENDS = 3;
/** Every event has this many slots; the ones left over are filled with noise. */
export const MAX_FRIENDS = 7;

const HEX64 = /^[0-9a-f]{64}$/;
const PIECE_TAG = 'buzz-recovery-piece';
/** Of these many friends, this many are enough unless the person says otherwise. */
export const usualNeed = (friends: number): number => Math.min(friends - 1, Math.floor(friends / 2) + 1);

const pieceSchema = z.object({
  v: z.literal(1),
  /** Pieces of one split belong together; another split makes new ones. */
  set: z.string().regex(/^[0-9a-f]{16}$/),
  need: z.number().int().min(2).max(MAX_FRIENDS - 1),
  piece: z.string().max(100),
});
export type Piece = z.infer<typeof pieceSchema>;

const contentSchema = z.object({
  v: z.literal(1),
  slots: z.array(z.tuple([z.string().regex(/^[0-9a-f]$/), z.string().max(2000)])).max(MAX_FRIENDS),
  mine: z.string(),
});

const setupSchema = z.object({
  friends: z.array(z.string().regex(HEX64)).min(1).max(MAX_FRIENDS),
  need: z.number().int().min(2),
  set: z.string(),
});
export type RecoverySetup = z.infer<typeof setupSchema>;

/** Where the pieces are published and looked for, beside the account's own relays. */
export const RECOVERY_RELAYS = uniqueRelays([...APP_RELAYS.relays.map(({ url }) => url), ...DISCOVERY_RELAYS]);
/**
 * Where friends' answers are left. Not our own relay: it hands sealed messages only to whoever is
 * logged in to it as the receiver, and the one asking has no account.
 */
export const ANSWER_RELAYS = ['wss://relay.ditto.pub/', 'wss://relay.dreamith.to/', 'wss://relay.primal.net/', 'wss://nos.lol/'];

/**
 * One digit of a hash of the pair, so a friend's app seldom tries (and their signer seldom asks
 * about) slots of others. It fits one person in 16, so it doesn't give a friend away, and it stays
 * the same each time, so several events tell no more than one.
 */
const hintOf = (owner: string, friend: string): string => bytesToHex(sha256(utf8ToBytes(`${RECOVERY_D}|${owner}|${friend}`)))[0];
const noiseHint = (): string => bytesToHex(crypto.getRandomValues(new Uint8Array(1)))[0];

function shuffled<T>(items: T[]): T[] {
  return items.map((item) => ({ item, at: crypto.getRandomValues(new Uint32Array(1))[0] })).sort((a, b) => a.at - b.at).map(({ item }) => item);
}

/** The content of the event that lets `need` of these friends bring the key back. */
export async function splitKey(nsec: string, friends: string[], need: number): Promise<string> {
  const decoded = nip19.decode(nsec);
  if (decoded.type !== 'nsec') throw new Error('Invalid nsec key');
  if (friends.length < MIN_FRIENDS || friends.length > MAX_FRIENDS || new Set(friends).size !== friends.length || need < 2 || need >= friends.length) {
    throw new Error('Invalid recovery friends');
  }
  const secret = decoded.data;
  const owner = getPublicKey(secret);
  if (friends.includes(owner)) throw new Error('Invalid recovery friends');
  const { split } = await import('shamir-secret-sharing');
  const pieces = await split(secret, friends.length, need);
  const set = bytesToHex(crypto.getRandomValues(new Uint8Array(8)));
  const text = (piece: Uint8Array) => JSON.stringify({ v: 1, set, need, piece: base64.encode(piece) } satisfies Piece);
  const slots = friends.map((friend, index): [string, string] =>
    [hintOf(owner, friend), nip44.v2.encrypt(text(pieces[index]), nip44.v2.utils.getConversationKey(secret, friend))]);
  while (slots.length < MAX_FRIENDS) {
    slots.push([noiseHint(), nip44.v2.encrypt(text(crypto.getRandomValues(new Uint8Array(33))), crypto.getRandomValues(new Uint8Array(32)))]);
  }
  const setup = JSON.stringify({ friends, need, set } satisfies RecoverySetup);
  // As long as a list of the most friends, so its length doesn't tell how many there are.
  const mine = nip44.v2.encrypt(setup.padEnd(setup.length + (MAX_FRIENDS - friends.length) * 67), nip44.v2.utils.getConversationKey(secret, owner));
  pieces.forEach((piece) => piece.fill(0));
  secret.fill(0);
  return JSON.stringify({ v: 1, slots: shuffled(slots), mine });
}

function contentOf(event: NostrEvent | undefined): z.infer<typeof contentSchema> | undefined {
  if (!event?.content) return undefined;
  try {
    return contentSchema.parse(JSON.parse(event.content));
  } catch {
    return undefined;
  }
}

/** Whether friends can help with this event. Turning recovery off leaves an empty one. */
export const canRecover = (event: NostrEvent | undefined): boolean => !!contentOf(event);

/** The account's newest recovery event among these. */
export function newestRecovery(events: NostrEvent[], owner: string): NostrEvent | undefined {
  return events
    .filter((event) => event.kind === RECOVERY_KIND && event.pubkey === owner && event.tags.some(([name, value]) => name === 'd' && value === RECOVERY_D))
    .sort((a, b) => b.created_at - a.created_at)[0];
}

/** Who the owner chose, read with their own key. */
export async function readSetup(event: NostrEvent | undefined, signer: NostrSigner): Promise<RecoverySetup | null> {
  const content = contentOf(event);
  if (!event || !content || !signer.nip44) return null;
  try {
    return setupSchema.parse(JSON.parse(await signer.nip44.decrypt(event.pubkey, content.mine)));
  } catch {
    return null;
  }
}

/** The piece this friend holds, or undefined when they are not one of the owner's recovery friends. */
export async function findPiece(event: NostrEvent | undefined, friend: string, signer: NostrSigner): Promise<Piece | undefined> {
  const content = contentOf(event);
  if (!event || !content || !signer.nip44) return undefined;
  const hint = hintOf(event.pubkey, friend);
  for (const [slotHint, sealed] of content.slots) {
    if (slotHint !== hint) continue;
    try {
      return pieceSchema.parse(JSON.parse(await signer.nip44.decrypt(event.pubkey, sealed)));
    } catch {
      // Someone else's, or noise.
    }
  }
  return undefined;
}

/* ------------------------------ asking for the key ------------------------------ */

const REQUEST_KEY = 'nostr-buzz:recovery';
const REQUEST_MS = 14 * 24 * 60 * 60 * 1000;

/** A search for a lost key, kept on this device while friends answer. */
export interface RecoveryRequest {
  owner: string;
  /** A key made for this request alone: friends encrypt their pieces to it. */
  secret: string;
  at: number;
}

export function startRequest(owner: string): RecoveryRequest {
  const request = { owner, secret: bytesToHex(generateSecretKey()), at: Date.now() };
  try {
    localStorage.setItem(REQUEST_KEY, JSON.stringify(request));
  } catch {
    // Storage is off: it lasts as long as the page.
  }
  return request;
}

export function openRequest(): RecoveryRequest | undefined {
  try {
    const { owner, secret, at } = JSON.parse(localStorage.getItem(REQUEST_KEY) ?? '{}') as Record<string, unknown>;
    if (typeof owner === 'string' && HEX64.test(owner) && typeof secret === 'string' && HEX64.test(secret) && typeof at === 'number' && Date.now() - at < REQUEST_MS) {
      return { owner, secret, at };
    }
    localStorage.removeItem(REQUEST_KEY);
  } catch {
    // Nothing kept.
  }
  return undefined;
}

export function endRequest(): void {
  try {
    localStorage.removeItem(REQUEST_KEY);
  } catch {
    // Nothing kept.
  }
}

export const requestPubkey = (request: RecoveryRequest): string => getPublicKey(hexToBytes(request.secret));

/** The link friends open. The request's key sits behind the #, which browsers never send to a server. */
export const recoveryLink = (owner: string, asker: string): string =>
  `${window.location.origin}/recover/${nip19.npubEncode(owner)}#r=${asker}`;

export function askerOf(hash: string): string | undefined {
  const asker = new URLSearchParams(hash.replace(/^#/, '')).get('r');
  return asker && HEX64.test(asker) ? asker : undefined;
}

/**
 * Eight digits both sides see, to compare on a call: they show the link wasn't swapped on its way.
 * Slow to work out on purpose, so nobody can try keys until one has the same digits.
 */
export async function recoveryCode(owner: string, asker: string): Promise<string> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(asker), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(`${RECOVERY_D}|${owner}`), iterations: 300_000 }, base, 64);
  const digits = String(new DataView(bits).getBigUint64(0) % 100_000_000n).padStart(8, '0');
  return `${digits.slice(0, 4)} ${digits.slice(4)}`;
}

/** The friend's answer: their piece, sealed for the request's key (NIP-59). */
export async function wrapPiece(piece: Piece, asker: string, friend: string, signer: NostrSigner): Promise<NostrEvent> {
  const rumor = createRumor({ pubkey: friend, kind: DM_KIND.chat, content: JSON.stringify(piece), tags: [['p', asker], ['t', PIECE_TAG]] });
  return wrapSeal(await sealRumor(signer, rumor, asker), asker);
}

export interface Answer {
  friend: string;
  piece: Piece;
}

/** The pieces among what arrived for a request, one from each friend. */
export async function readAnswers(wraps: NostrEvent[], signer: NostrSigner): Promise<Answer[]> {
  const answers = new Map<string, Answer & { at: number }>();
  for (const wrap of wraps) {
    try {
      const rumor = await unwrapGiftWrap(signer, wrap);
      if (!rumor.tags.some(([name, value]) => name === 't' && value === PIECE_TAG)) continue;
      const piece = pieceSchema.parse(JSON.parse(rumor.content));
      if ((answers.get(rumor.pubkey)?.at ?? -1) < rumor.created_at) answers.set(rumor.pubkey, { friend: rumor.pubkey, piece, at: rumor.created_at });
    } catch {
      // Not an answer.
    }
  }
  return [...answers.values()].map(({ friend, piece }) => ({ friend, piece }));
}

function* choose<T>(items: T[], count: number): Generator<T[]> {
  if (count === 0) {
    yield [];
    return;
  }
  for (let index = 0; index <= items.length - count; index++) {
    for (const rest of choose(items.slice(index + 1), count - 1)) yield [items[index], ...rest];
  }
}

/** The answers that belong together: the split most friends answered from. */
export function largestSet(answers: Answer[]): Answer[] {
  const sets = new Map<string, Answer[]>();
  for (const answer of answers) {
    const id = `${answer.piece.set}:${answer.piece.need}`;
    sets.set(id, [...(sets.get(id) ?? []), answer]);
  }
  return [...sets.values()].sort((a, b) => b.length - a.length)[0] ?? [];
}

/**
 * The key, once enough pieces are here. A wrong piece can't pass: what comes out must be the key of
 * this very account, so with more pieces than needed every choice of them is tried.
 */
export async function joinPieces(owner: string, answers: Answer[]): Promise<string | undefined> {
  const own = largestSet(answers).slice(0, MAX_FRIENDS);
  const need = own[0]?.piece.need;
  if (!need || own.length < need) return undefined;
  const { combine } = await import('shamir-secret-sharing');
  for (const chosen of choose(own, need)) {
    try {
      const secret = await combine(chosen.map(({ piece }) => base64.decode(piece.piece)));
      if (secret.length === 32 && getPublicKey(secret) === owner) return nip19.nsecEncode(secret);
    } catch {
      // A broken piece among these.
    }
  }
  return undefined;
}
