/** Types for hokm.js: the rules shared by the app and the points server. */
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

export const HOKM: 'hokm-v1';
export const SUITS: string;
export const RANKS: string;
export const TRICKS_TO_WIN: number;
export const FIRST_CARDS: number;

export interface HokmSetup {
  game: 'hokm';
  id: string;
  host: string;
  /** In seat order: players 0 and 2 are one team, 1 and 3 the other. */
  players: string[];
  /** The ruler (player index): gets five cards first and names trump. */
  hakem: number;
  createdAt: number;
}

export interface TrickCard { by: number; card: string }

export interface HokmState {
  setup: HokmSetup;
  joined: string[];
  started: boolean;
  /** The hash of the dealt deck, once the dealer has dealt. */
  commit?: string;
  /** The trump suit (S, H, D or C), once the ruler has named it. */
  trump?: string;
  active: boolean[];
  turn: number;
  last: { id: string; n: number; at: number };
  finished: boolean;
  winners: string[];
  /** Tricks won by each team. */
  tricks: number[];
  /** The cards on the table. */
  trick: TrickCard[];
  lastTrick?: { cards: TrickCard[]; winner: number };
  played: string[];
  plies: number;
  /** The dealer showed the deck and the plays were checked against it. */
  checked: boolean;
  /** The player caught cheating by that check. */
  cheat?: number;
  deck?: string[];
  end?: 'won' | 'left' | 'cheat';
}

export type HokmAction =
  | { type: 'join' }
  | { type: 'trump'; suit: string }
  | { type: 'play'; card: string }
  | { type: 'resign' }
  | { type: 'timeout'; player: string };

export function fullDeck(): string[];
export function teamOf(index: number): number;
export function handOf(deck: string[], index: number): string[];
export function parseHokmStart(event: SignedEvent): HokmSetup | undefined;
export function trickWinner(cards: string[], trump: string): number;
export function playable(hand: string[], trick: TrickCard[]): string[];
export function replayHokm(setup: HokmSetup, events: readonly SignedEvent[], tools: { verify: (event: SignedEvent) => boolean; sha256: (text: string) => string; dealer: string }): HokmState;
export function hokmStartTemplate(host: string, others: string[]): Template;
export function hokmStepTemplate(state: HokmState, action: HokmAction): Template;
