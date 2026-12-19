/**
 * Dice games (Snakes and Ladders, Ludo, backgammon) in the app. The rules live in
 * push-server/rules/dice-games.js, shared with the points server; this file adds what only
 * a player's own device does: making the secret seed, keeping it, and showing the next value.
 *
 * The seed is stored in the player's own start or join event, encrypted to themselves
 * (NIP-44), so any of their devices can go on with the game.
 */
import type { NostrEvent } from '@nostrify/nostrify';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';

import {
  chainValue, diceJoinTemplate, diceStartTemplate, diceStepTemplate, type DiceState, type DiceTag, rollHash,
} from '../../../push-server/rules/dice-games.js';

export * from '../../../push-server/rules/dice-games.js';

const encoder = new TextEncoder();
export const sha256Hex = (text: string) => bytesToHex(sha256(encoder.encode(text)));

/** The part of a signer the dice need: encryption to oneself. */
export interface SeedSigner {
  nip44?: {
    encrypt(pubkey: string, plaintext: string): Promise<string>;
    decrypt(pubkey: string, ciphertext: string): Promise<string>;
  };
}

export interface Player {
  pubkey: string;
  signer: SeedSigner;
}

const HEX64 = /^[0-9a-f]{64}$/;
/** Seeds this device has made or opened, by their commit. Never stored in the clear. */
const seeds = new Map<string, string>();
const tagOf = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1];

async function newSeed({ pubkey, signer }: Player) {
  if (!signer.nip44) throw new Error('This sign-in cannot keep the dice secret (NIP-44 is missing).');
  const seed = bytesToHex(randomBytes(32));
  const commit = chainValue(seed, 0, sha256Hex);
  const sealed = await signer.nip44.encrypt(pubkey, seed);
  seeds.set(commit, seed);
  return { commit, sealed };
}

/** The start event of a new dice game, with the first player's commit. */
export async function newDiceGame(tag: DiceTag, player: Player, others: string[]) {
  const { commit, sealed } = await newSeed(player);
  return diceStartTemplate(tag, player.pubkey, others, commit, sealed);
}

/**
 * The player's seed for this game: from their own start or join event, opened with their key.
 * With several joins, the one whose chain matches what the game has seen from them is taken.
 */
async function seedOf(state: DiceState, by: number, start: NostrEvent, events: readonly NostrEvent[], { pubkey, signer }: Player): Promise<string> {
  const own = by === 0 ? [start] : events.filter((event) => event.pubkey === pubkey && tagOf(event, 'action') === 'join');
  for (const event of own) {
    const commit = tagOf(event, 'commit') ?? '';
    const sealed = tagOf(event, 'seed');
    if (!HEX64.test(commit) || !sealed) continue;
    let seed = seeds.get(commit);
    if (!seed) {
      if (!signer.nip44) throw new Error('This sign-in cannot open the dice (NIP-44 is missing).');
      try {
        seed = (await signer.nip44.decrypt(pubkey, sealed)).trim();
      } catch {
        continue;
      }
      if (!HEX64.test(seed) || chainValue(seed, 0, sha256Hex) !== commit) continue;
      seeds.set(commit, seed);
    }
    if (chainValue(seed, state.moves[by], sha256Hex) === state.shown[by]) return seed;
  }
  throw new Error('The dice for this game are not on this account.');
}

export interface DiceContext {
  start: NostrEvent;
  events: readonly NostrEvent[];
  player: Player;
}

/** The player's next reveal and the hash their next move's dice come from. */
export async function nextRoll(state: DiceState, { start, events, player }: DiceContext): Promise<{ reveal: string; rand: string }> {
  const by = state.setup.players.indexOf(player.pubkey);
  if (by === -1) throw new Error('Not a player of this game.');
  const seed = await seedOf(state, by, start, events, player);
  const reveal = chainValue(seed, state.moves[by] + 1, sha256Hex);
  return { reveal, rand: rollHash(state, by, reveal, sha256Hex) };
}

/** What a player does in a dice game. `play` is a move in the game's own notation. */
export type DicePlay =
  | { type: 'join' }
  | { type: 'play'; m: string }
  | { type: 'resign' }
  | { type: 'timeout'; player: string };

/** The unsigned event for a player's next step. */
export async function diceTemplate(state: DiceState, action: DicePlay, context: DiceContext) {
  if (action.type === 'join') {
    const { commit, sealed } = await newSeed(context.player);
    return diceJoinTemplate(state.setup, commit, sealed);
  }
  if (action.type !== 'play') return diceStepTemplate(state, action);
  const { reveal } = await nextRoll(state, context);
  return diceStepTemplate(state, { type: 'move', m: action.m, reveal });
}
