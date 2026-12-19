import type { NostrEvent } from '@nostrify/nostrify';

import { type ChessAction, chessActionTemplate, type ChessState, replayChess } from '@/lib/games/chess';
import { actionTemplate, type GameAction, type GameState, parseStart, replayGame } from '@/lib/games/combs';
import { parseChessStart } from '@/lib/games/starts';

/** A game this app can play, replayed from its events. */
export type Game = { type: 'combs'; state: GameState } | { type: 'chess'; state: ChessState };
export type AnyAction = GameAction | ChessAction;

export function replayAny(start: NostrEvent, events: readonly NostrEvent[], verify: (event: NostrEvent) => boolean): Game | undefined {
  const combs = parseStart(start);
  if (combs) return { type: 'combs', state: replayGame(combs, events, verify) };
  const chess = parseChessStart(start);
  if (chess) return { type: 'chess', state: replayChess(chess, events, verify) };
  return undefined;
}

/** The event for a player's next step. An action of the other game's kind is refused. */
export function stepTemplate(game: Game, action: AnyAction) {
  const { state } = game;
  const last = action.type === 'join' ? undefined : state.last;
  if (game.type === 'chess') {
    if (action.type === 'edge') throw new Error('Not a chess move.');
    return chessActionTemplate(state.setup.id, action, last);
  }
  if (action.type === 'move' || action.type === 'draw') throw new Error('Not a Combs move.');
  return actionTemplate(state.setup.id, action, last);
}
