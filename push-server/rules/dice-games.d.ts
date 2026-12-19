/** Types for dice-games.js: the rules shared by the app and the points server. */
interface SignedEvent {
  id: string;
  pubkey: string;
  kind: number;
  created_at: number;
  content: string;
  tags: string[][];
  sig: string;
}
type Template = Pick<SignedEvent, 'kind' | 'content' | 'tags' | 'created_at'>;
type Sha256 = (text: string) => string;

export const GAME_KIND: number;
export const SNAKES: 'snakes-v1';
export const LUDO: 'ludo-v1';
export const BACKGAMMON: 'backgammon-v1';
export const TIMEOUT_SECONDS: number;
export const MAX_GAME_EVENTS: number;
export const CHAIN_LENGTH: number;

export type DiceTag = typeof SNAKES | typeof LUDO | typeof BACKGAMMON;
export type DiceGame = 'snakes' | 'ludo' | 'backgammon';

export function chainValue(seed: string, index: number, sha256: Sha256): string;
export function diceFrom(hex: string, count: number): number[];

export const SNAKES_END: number;
export const SNAKES_JUMPS: Record<number, number>;
export interface SnakesBoard { pos: number[] }

export const LUDO_TRACK: number;
export const LUDO_DONE: number;
export const LUDO_SAFE: number[];
export const LUDO_TOKENS: number;
export interface LudoBoard { tokens: number[][] }
export function ludoSeats(count: number): number[];
export function ludoSquare(seat: number, pos: number): number;
export function ludoTarget(board: LudoBoard, by: number, token: number, die: number): number | undefined;
export function ludoMovable(board: LudoBoard, by: number, die: number): number[];

export const BG_BAR: number;
export const BG_OFF: number;
export interface BackgammonBoard { points: number[]; bar: number[]; off: number[] }
export interface BackgammonStep { from: number; to: number; hit: boolean }
export function bgCount(board: BackgammonBoard, by: number, point: number): number;
export function bgSequences(board: BackgammonBoard, by: number, dice: number[]): BackgammonStep[][];
export function bgPreview(board: BackgammonBoard, by: number, steps: BackgammonStep[], dice: number[]): BackgammonBoard;

export interface DiceSetup {
  game: DiceGame;
  tag: DiceTag;
  id: string;
  host: string;
  /** In turn order; the host is first. */
  players: string[];
  commit: string;
  createdAt: number;
}

/** What the last move rolled and did. Which fields are set depends on the game. */
export interface DiceRoll {
  by: number;
  dice: number[];
  /** Snakes and Ladders: the square before, the one landed on, and the one after a snake or ladder. Ludo: the piece's places. */
  from?: number;
  landed?: number;
  to?: number;
  token?: number;
  captured?: [number, number][];
  steps?: BackgammonStep[];
}

export interface DiceState<B = SnakesBoard | LudoBoard | BackgammonBoard> {
  setup: DiceSetup;
  joined: string[];
  /** Everyone has joined. */
  started: boolean;
  /** The first step was made: the joins that count are fixed. */
  begun: boolean;
  /** The join event of each other player that the first step will fix. */
  pins: string[];
  /** The latest chain value each player has shown (their commit at first). */
  shown: string[];
  /** Moves made by each player: the next reveal is chain value `moves + 1`. */
  moves: number[];
  active: boolean[];
  turn: number;
  last: { id: string; n: number; at: number };
  finished: boolean;
  winners: string[];
  board: B;
  roll?: DiceRoll;
  plies: number;
  end?: 'won' | 'left';
}

export type DiceAction =
  | { type: 'move'; m: string; reveal: string }
  | { type: 'resign' }
  | { type: 'timeout'; player: string };

export function parseDiceStart(event: SignedEvent): DiceSetup | undefined;
export function rollHash(state: DiceState, by: number, reveal: string, sha256: Sha256): string;
export function replayDice(setup: DiceSetup, events: readonly SignedEvent[], tools: { verify: (event: SignedEvent) => boolean; sha256: Sha256 }): DiceState;
export function diceStartTemplate(tag: DiceTag, host: string, others: string[], commit: string, sealed: string): Template;
export function diceJoinTemplate(setup: DiceSetup, commit: string, sealed: string): Template;
export function diceStepTemplate(state: DiceState, action: DiceAction): Template;
