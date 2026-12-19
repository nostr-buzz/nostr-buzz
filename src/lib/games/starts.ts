/**
 * What starts a game of chess, and who plays any game. Kept apart from the chess rules so
 * the rest of the app can read a game's players without loading them.
 */
import type { NostrEvent } from '@nostrify/nostrify';

import { GAME_KIND } from '@/lib/games/combs';

export const CHESS = 'chess-v1';

const HEX64 = /^[0-9a-f]{64}$/;
const tagOf = (event: Pick<NostrEvent, 'tags'>, name: string) => event.tags.find(([key]) => key === name)?.[1];

export interface ChessSetup {
  id: string;
  host: string;
  /** The host, then the one they invited. */
  players: string[];
  /** Who plays White (0 or 1): the last digit of the game id decides, so neither side picks. */
  white: number;
  createdAt: number;
}

export function parseChessStart(event: NostrEvent): ChessSetup | undefined {
  if (event.kind !== GAME_KIND || tagOf(event, 'game') !== CHESS || tagOf(event, 'e')) return undefined;
  const players = event.tags.filter(([name]) => name === 'p').map(([, value]) => value);
  if (players.length !== 2 || players[0] === players[1] || !players.every((pubkey) => HEX64.test(pubkey))) return undefined;
  if (players[0] !== event.pubkey || !HEX64.test(event.id)) return undefined;
  return { id: event.id, host: event.pubkey, players, white: parseInt(event.id[63], 16) % 2, createdAt: event.created_at };
}

/** The players of any game, from its start event: two to four, the author first. */
export function gamePlayers(event: NostrEvent): string[] | undefined {
  if (event.kind !== GAME_KIND || !tagOf(event, 'game') || tagOf(event, 'e')) return undefined;
  const players = event.tags.filter(([name]) => name === 'p').map(([, value]) => value);
  if (players.length < 2 || players.length > 4 || new Set(players).size !== players.length) return undefined;
  return players.every((pubkey) => HEX64.test(pubkey)) && players[0] === event.pubkey ? players : undefined;
}
