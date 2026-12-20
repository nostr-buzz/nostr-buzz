/**
 * A call for everyone in one game. A player opens a room on the meeting service, closed with a
 * key, and tells the other players in the game's own channel (kind 8194, a `call` tag): the
 * key goes to each of them encrypted. Whoever opened the room ends it; the game's end ends it too.
 */
import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';

import { GAME_CHAT_KIND } from '@/lib/games/chat';

/** Relays that honour NIP-40 drop the invitation by then. */
const LIFETIME_SECONDS = 6 * 3600;
const ROOM = /^game-[0-9a-f]{24}$/;
const KEY = /^[0-9a-f]{32}$/;

export interface GameCall {
  /** The room on the meeting service. */
  room: string;
  key: string;
  /** Who opened it. */
  by: string;
  at: number;
  video: boolean;
}

interface Entry { call?: GameCall; ended: string[] }

const games = new Map<string, Map<string, Entry>>();
const current = new Map<string, GameCall | undefined>();
const listeners = new Set<() => void>();
const tagOf = (event: Pick<NostrEvent, 'tags'>, name: string) => event.tags.find((tag) => tag[0] === name);
const hex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');

function settle(gameId: string) {
  // Two players may open a room at the same moment: everyone picks the same one, the earliest.
  const open = [...(games.get(gameId)?.values() ?? [])].flatMap(({ call, ended }) => (call && !ended.includes(call.by) ? [call] : []));
  const next = open.sort((a, b) => a.at - b.at || (a.room < b.room ? -1 : 1))[0];
  if (current.get(gameId) === next) return;
  current.set(gameId, next);
  listeners.forEach((listener) => listener());
}

function entry(gameId: string, room: string): Entry {
  const rooms = games.get(gameId) ?? new Map<string, Entry>();
  games.set(gameId, rooms);
  const found = rooms.get(room) ?? { ended: [] };
  rooms.set(room, found);
  return found;
}

export function subscribeGameCall(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The call the game's players can join now, if there is one. */
export const gameCall = (gameId: string) => current.get(gameId);

export const hasGameCall = (gameId: string, room: string) => !!games.get(gameId)?.get(room)?.call;

export function putGameCall(gameId: string, call: GameCall) {
  entry(gameId, call.room).call ??= call;
  settle(gameId);
}

/** `by` said the room is closed. It counts when they are the one who opened it. */
export function endGameCall(gameId: string, room: string, by: string) {
  const found = entry(gameId, room);
  if (!found.ended.includes(by)) found.ended.push(by);
  settle(gameId);
}

/** The game ended: nothing of its calls is kept. */
export function clearGameCalls(gameId: string) {
  games.delete(gameId);
  settle(gameId);
}

export function mintGameCall(me: string, video: boolean): GameCall {
  return { room: `game-${hex(12)}`, key: hex(16), by: me, at: Math.floor(Date.now() / 1000), video };
}

const expiry = (at: number) => ['expiration', String(at + LIFETIME_SECONDS)];

/** The invitations: one for each other player, the key encrypted to them. */
export async function signGameCall(signer: NostrSigner, gameId: string, players: readonly string[], call: GameCall): Promise<NostrEvent[]> {
  if (!signer.nip44) throw new Error('This login cannot encrypt.');
  const events: NostrEvent[] = [];
  for (const player of new Set(players)) {
    if (player === call.by) continue;
    events.push(await signer.signEvent({
      kind: GAME_CHAT_KIND,
      content: await signer.nip44.encrypt(player, call.key),
      created_at: call.at,
      tags: [['e', gameId], ['p', player], ['call', call.room], ...(call.video ? [['call-type', 'video']] : []), expiry(call.at), ['alt', 'A call in a game on nostr.buzz']],
    }));
  }
  return events;
}

/** One public note that the room is closed. */
export function signGameCallEnd(signer: NostrSigner, gameId: string, room: string): Promise<NostrEvent> {
  const at = Math.floor(Date.now() / 1000);
  return signer.signEvent({
    kind: GAME_CHAT_KIND, content: '', created_at: at,
    tags: [['e', gameId], ['call', room, 'ended'], expiry(at), ['alt', 'A call in a game on nostr.buzz ended']],
  });
}

export type GameCallHeader = { room: string; by: string } & ({ ended: true } | { ended: false; other: string; at: number; video: boolean });

/** What an event says about a call of this game, or nothing when it is not about one (or not for this player). */
export function gameCallHeader(event: NostrEvent, gameId: string, players: readonly string[], me: string): GameCallHeader | undefined {
  if (event.kind !== GAME_CHAT_KIND || tagOf(event, 'e')?.[1] !== gameId || !players.includes(event.pubkey)) return undefined;
  const call = tagOf(event, 'call');
  const room = call?.[1];
  if (!call || !room || !ROOM.test(room)) return undefined;
  if (call[2] === 'ended') return { room, by: event.pubkey, ended: true };
  const to = tagOf(event, 'p')?.[1];
  if (!to || !players.includes(to) || to === event.pubkey) return undefined;
  // The one who opened the room reads the key from a copy made for someone else.
  const other = event.pubkey === me ? to : to === me ? event.pubkey : undefined;
  if (!other) return undefined;
  return { room, by: event.pubkey, ended: false, other, at: event.created_at, video: tagOf(event, 'call-type')?.[1] === 'video' };
}

/** Reads the key of an invitation whose header was accepted. */
export async function openGameCall(signer: NostrSigner, event: NostrEvent, header: Extract<GameCallHeader, { ended: false }>): Promise<GameCall | undefined> {
  if (!signer.nip44) return undefined;
  const key = await signer.nip44.decrypt(header.other, event.content);
  return KEY.test(key) ? { room: header.room, key, by: header.by, at: header.at, video: header.video } : undefined;
}
