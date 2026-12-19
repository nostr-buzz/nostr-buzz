import type { NostrEvent } from '@nostrify/nostrify';

import { type ChessAction, chessActionTemplate, type ChessState, replayChess } from '@/lib/games/chess';
import { actionTemplate, type GameAction, type GameState, parseStart, replayGame } from '@/lib/games/combs';
import {
  type BackgammonBoard, type DiceContext, type DicePlay, type DiceState, diceTemplate, type LudoBoard, parseDiceStart, replayDice,
  sha256Hex, type SnakesBoard,
} from '@/lib/games/dice';
import { type HokmState, hokmStepTemplate, parseHokmStart, replayHokm } from '@/lib/games/hokm';
import { parseChessStart } from '@/lib/games/starts';

/** A game this app can play, replayed from its events. */
export type Game =
  | { type: 'combs'; state: GameState }
  | { type: 'chess'; state: ChessState }
  | { type: 'snakes'; state: DiceState<SnakesBoard> }
  | { type: 'ludo'; state: DiceState<LudoBoard> }
  | { type: 'backgammon'; state: DiceState<BackgammonBoard> }
  | { type: 'hokm'; state: HokmState };
export type DiceGameOf = Extract<Game, { type: 'snakes' | 'ludo' | 'backgammon' }>;
/** In Hokm: naming the trump suit, or playing a card. */
export type HokmPlay = { type: 'trump'; suit: string } | { type: 'card'; card: string };
export type AnyAction = GameAction | ChessAction | DicePlay | HokmPlay;

export const isDice = (game: Game): game is DiceGameOf => game.type === 'snakes' || game.type === 'ludo' || game.type === 'backgammon';

/** `dealer`: the server key that deals Hokm; without it a game of Hokm shows as not dealt yet. */
export function replayAny(start: NostrEvent, events: readonly NostrEvent[], verify: (event: NostrEvent) => boolean, dealer = ''): Game | undefined {
  const combs = parseStart(start);
  if (combs) return { type: 'combs', state: replayGame(combs, events, verify) };
  const chess = parseChessStart(start);
  if (chess) return { type: 'chess', state: replayChess(chess, events, verify) };
  const dice = parseDiceStart(start);
  if (dice) return { type: dice.game, state: replayDice(dice, events, { verify, sha256: sha256Hex }) } as DiceGameOf;
  const hokm = parseHokmStart(start);
  if (hokm) return { type: 'hokm', state: replayHokm(hokm, events, { verify, sha256: sha256Hex, dealer }) };
  return undefined;
}

/** The event for a player's next step. An action of another game's kind is refused. */
export async function stepTemplate(game: Game, action: AnyAction, context: DiceContext) {
  if (game.type === 'hokm') {
    if (action.type === 'card') return hokmStepTemplate(game.state, { type: 'play', card: action.card });
    if (action.type === 'trump' || action.type === 'join' || action.type === 'resign' || action.type === 'timeout') return hokmStepTemplate(game.state, action);
    throw new Error('Not a move of this game.');
  }
  if (action.type === 'trump' || action.type === 'card') throw new Error('Not a move of this game.');
  if (isDice(game)) {
    if (action.type === 'edge' || action.type === 'move' || action.type === 'draw') throw new Error('Not a move of this game.');
    return diceTemplate(game.state, action, context);
  }
  if (action.type === 'play') throw new Error('Not a move of this game.');
  const last = action.type === 'join' ? undefined : game.state.last;
  if (game.type === 'chess') {
    if (action.type === 'edge') throw new Error('Not a chess move.');
    return chessActionTemplate(game.state.setup.id, action, last);
  }
  if (action.type === 'move' || action.type === 'draw') throw new Error('Not a Combs move.');
  return actionTemplate(game.state.setup.id, action, last);
}
