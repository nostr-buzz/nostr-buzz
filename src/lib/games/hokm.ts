/**
 * Hokm in the app. The rules live in push-server/rules/hokm.js, shared with the nostr.buzz
 * server, which also deals the cards. This file asks that server for the deal and opens the
 * player's own hand (encrypted to them with NIP-44).
 */
import type { NostrEvent } from '@nostrify/nostrify';
import { verifyEvent } from 'nostr-tools';

import { PUSH_SERVER } from '@/lib/push/client';

import { GAME_KIND } from './combs';

export * from '../../../push-server/rules/hokm.js';

const HEX64 = /^[0-9a-f]{64}$/;
const KEY_STORE = 'nostr-buzz:games-key';

/** The public key of the server's dealer. It never changes, so it is kept on the device. */
export async function fetchGamesKey(signal: AbortSignal): Promise<string> {
  try {
    const kept = localStorage.getItem(KEY_STORE) ?? '';
    if (HEX64.test(kept)) return kept;
  } catch {
    // No storage: ask each time.
  }
  if (!PUSH_SERVER) throw new Error('No game server');
  const response = await fetch(`${PUSH_SERVER}/games/key`, { signal });
  if (!response.ok) throw new Error(`Game server: ${response.status}`);
  const body: unknown = await response.json();
  const pubkey = body && typeof body === 'object' ? (body as Record<string, unknown>).pubkey : undefined;
  if (typeof pubkey !== 'string' || !HEX64.test(pubkey)) throw new Error('Game server: bad reply');
  try {
    localStorage.setItem(KEY_STORE, pubkey);
  } catch {
    // Kept for this visit only.
  }
  return pubkey;
}

/** Ask the server to deal what the game is owed. Returns its signed events for this game. */
export async function requestDeal(gameId: string, dealer: string, signal: AbortSignal): Promise<NostrEvent[]> {
  if (!PUSH_SERVER) throw new Error('No game server');
  const response = await fetch(`${PUSH_SERVER}/games/deal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ game: gameId }),
    signal,
  });
  if (!response.ok) throw new Error(`Game server: ${response.status}`);
  const body: unknown = await response.json();
  const dealt = body && typeof body === 'object' ? (body as Record<string, unknown>).dealt : undefined;
  if (!Array.isArray(dealt)) return [];
  return dealt.filter((event: unknown): event is NostrEvent => {
    if (!event || typeof event !== 'object') return false;
    const { kind, pubkey, tags } = event as Partial<NostrEvent>;
    if (kind !== GAME_KIND || pubkey !== dealer || !Array.isArray(tags)) return false;
    return tags.some((tag) => tag[0] === 'e' && tag[1] === gameId) && verifyEvent(event as NostrEvent);
  });
}

export interface HandSigner {
  nip44?: { decrypt(pubkey: string, ciphertext: string): Promise<string> };
}

const CARD = /^[2-9TJQKA][SHDC]$/;

/** The cards the dealer's events hold for this player. */
export async function openHand(events: readonly NostrEvent[], dealer: string, pubkey: string, signer: HandSigner): Promise<string[]> {
  if (!signer.nip44) throw new Error('This sign-in cannot open your cards (NIP-44 is missing).');
  const cards = new Set<string>();
  const seen = new Set<string>();
  for (const event of events) {
    if (event.pubkey !== dealer) continue;
    const action = event.tags.find(([name]) => name === 'action')?.[1];
    // Each part is dealt once; a second copy holds the same cards.
    if ((action !== 'deal' && action !== 'deal2') || seen.has(action)) continue;
    const sealed = event.tags.find((tag) => tag[0] === 'hand' && tag[1] === pubkey)?.[2];
    if (!sealed) continue;
    seen.add(action);
    for (const card of (await signer.nip44.decrypt(dealer, sealed)).split(',')) if (CARD.test(card)) cards.add(card);
  }
  return [...cards];
}
