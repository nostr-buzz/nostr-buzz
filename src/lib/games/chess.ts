/**
 * Chess for two, played like Combs: every step is a signed Nostr event (kind 8193) that names
 * the step before it, so anyone can replay a game and check who won. The rules of the board
 * come from chess.js; this file adds the turns, leaving, draws and the chain of steps.
 * The same rules run on the nostr.buzz server (push-server/games.js), which awards points.
 */
import type { NostrEvent } from '@nostrify/nostrify';
import { Chess, type Square } from 'chess.js';

import { type ChainStep, longestChain } from '@/lib/games/chain';
import { GAME_KIND, MAX_GAME_EVENTS, TIMEOUT_SECONDS } from '@/lib/games/combs';
import { CHESS, type ChessSetup } from '@/lib/games/starts';

const HEX64 = /^[0-9a-f]{64}$/;
/** From and to squares, then the new piece when a pawn is promoted: e2e4, e7e8q. */
const MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const tagOf = (event: Pick<NostrEvent, 'tags'>, name: string) => event.tags.find(([key]) => key === name)?.[1];

export type ChessAction =
  | { type: 'join' }
  | { type: 'move'; move: string }
  /** Offer a draw, or accept the other side's offer. */
  | { type: 'draw' }
  | { type: 'resign' }
  | { type: 'timeout'; player: string };

export type ChessEnd = 'checkmate' | 'stalemate' | 'repetition' | 'fifty' | 'material' | 'agreed' | 'left';

export interface ChessState {
  setup: ChessSetup;
  joined: string[];
  started: boolean;
  /** False once a player left or was skipped. */
  active: boolean[];
  /** Whose turn it is (player index). */
  turn: number;
  /** The last step of the chain: what the next one must name. */
  last: { id: string; n: number; at: number };
  finished: boolean;
  /** The winner, or both players after a draw. Empty until finished. */
  winners: string[];
  fen: string;
  /** How often each position has come up, for the draw by repetition. */
  seen: Record<string, number>;
  /** Moves made, counting each side's separately. */
  plies: number;
  /** The last move's squares, to mark on the board. */
  lastMove?: { from: string; to: string };
  /** Who has offered a draw (player index), or -1. A move takes the offer back. */
  drawOffer: number;
  /** The side to move is in check. */
  check: boolean;
  end?: ChessEnd;
}

interface Step extends ChainStep {
  action: Exclude<ChessAction, { type: 'join' }>;
}

function parseAction(event: NostrEvent, gameId: string): { join: true } | Step | undefined {
  if (event.kind !== GAME_KIND || tagOf(event, 'e') !== gameId) return undefined;
  const type = tagOf(event, 'action');
  if (type === 'join') return { join: true };
  const prev = tagOf(event, 'prev') ?? '';
  const n = Number(tagOf(event, 'n'));
  if (!HEX64.test(prev) || !Number.isSafeInteger(n) || n < 1) return undefined;
  if (type === 'move') {
    const move = tagOf(event, 'move') ?? '';
    return MOVE.test(move) ? { event, n, prev, action: { type, move } } : undefined;
  }
  if (type === 'resign' || type === 'draw') return { event, n, prev, action: { type } };
  if (type === 'timeout') {
    const player = tagOf(event, 'p') ?? '';
    return HEX64.test(player) ? { event, n, prev, action: { type, player } } : undefined;
  }
  return undefined;
}

type Template = Pick<NostrEvent, 'kind' | 'content' | 'tags' | 'created_at'>;
const now = () => Math.floor(Date.now() / 1000);

export function chessStartTemplate(host: string, other: string): Template {
  return {
    kind: GAME_KIND,
    content: '',
    created_at: now(),
    tags: [['game', CHESS], ['p', host], ['p', other], ['alt', 'A game of chess on nostr.buzz']],
  };
}

/** A join, or the next step after `last` (`n` = its number + 1). */
export function chessActionTemplate(gameId: string, action: ChessAction, last?: { id: string; n: number }): Template {
  const tags = [['e', gameId], ['action', action.type]];
  if (action.type !== 'join') {
    if (!last) throw new Error('A move needs the one before it.');
    tags.push(['prev', last.id], ['n', String(last.n + 1)]);
    if (action.type === 'move') tags.push(['move', action.move]);
    if (action.type === 'timeout') tags.push(['p', action.player]);
  }
  tags.push(['alt', 'A move in a game of chess on nostr.buzz']);
  return { kind: GAME_KIND, content: '', created_at: now(), tags };
}

/** A position without its move counters: what "the same position" means for repetition. */
const positionKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/** The player index of the side to move in `fen`. */
const sideToMove = (setup: ChessSetup, fen: string) => (fen.split(' ')[1] === 'w' ? setup.white : 1 - setup.white);

function leave(state: ChessState, index: number): ChessState {
  return {
    ...state,
    active: state.active.map((value, i) => (i === index ? false : value)),
    finished: true,
    winners: [state.setup.players[1 - index]],
    end: 'left',
  };
}

/** The state after one step, or undefined if the step breaks the rules. */
function apply(state: ChessState, step: Step): ChessState | undefined {
  if (!state.started || state.finished || step.n !== state.last.n + 1 || step.prev !== state.last.id) return undefined;
  const { players } = state.setup;
  const by = players.indexOf(step.event.pubkey);
  if (by === -1) return undefined;
  const next = { ...state, last: { id: step.event.id, n: step.n, at: step.event.created_at } };
  const action = step.action;
  if (action.type === 'resign') return leave(next, by);
  if (action.type === 'timeout') {
    if (by === state.turn || action.player !== players[state.turn] || step.event.created_at < state.last.at + TIMEOUT_SECONDS) return undefined;
    return leave(next, state.turn);
  }
  if (action.type === 'draw') {
    if (state.drawOffer === by) return undefined;
    if (state.drawOffer === -1) return { ...next, drawOffer: by };
    return { ...next, drawOffer: -1, finished: true, winners: [...players], end: 'agreed' };
  }
  if (by !== state.turn) return undefined;
  const chess = new Chess(state.fen);
  try {
    const made = chess.move({ from: action.move.slice(0, 2), to: action.move.slice(2, 4), promotion: action.move[4] });
    // One spelling per move: a promotion letter only where a pawn is promoted.
    if ((made.promotion ?? '') !== (action.move[4] ?? '')) return undefined;
  } catch {
    return undefined;
  }
  const fen = chess.fen();
  const key = positionKey(fen);
  const seen = { ...state.seen, [key]: (state.seen[key] ?? 0) + 1 };
  const end: ChessEnd | undefined = chess.isCheckmate() ? 'checkmate'
    : chess.isStalemate() ? 'stalemate'
    : chess.isInsufficientMaterial() ? 'material'
    : seen[key] >= 3 ? 'repetition'
    : chess.isDrawByFiftyMoves() ? 'fifty'
    : undefined;
  return {
    ...next,
    fen,
    seen,
    plies: state.plies + 1,
    lastMove: { from: action.move.slice(0, 2), to: action.move.slice(2, 4) },
    drawOffer: -1,
    check: chess.isCheck(),
    turn: sideToMove(state.setup, fen),
    finished: !!end,
    winners: !end ? [] : end === 'checkmate' ? [players[by]] : [...players],
    end,
  };
}

/**
 * Replay a game from its events (start excluded). `verify` checks signatures; events that fail
 * it, belong to someone else, or break the rules are ignored.
 */
export function replayChess(setup: ChessSetup, events: readonly NostrEvent[], verify: (event: NostrEvent) => boolean): ChessState {
  const joined = new Set([setup.host]);
  const children = new Map<string, Step[]>();
  const seen = new Set<string>();
  for (const event of events.slice(0, MAX_GAME_EVENTS)) {
    if (seen.has(event.id) || !setup.players.includes(event.pubkey)) continue;
    seen.add(event.id);
    const parsed = parseAction(event, setup.id);
    if (!parsed || !verify(event)) continue;
    if ('join' in parsed) joined.add(event.pubkey);
    else children.set(parsed.prev, [...(children.get(parsed.prev) ?? []), parsed]);
  }
  const start: ChessState = {
    setup,
    joined: setup.players.filter((pubkey) => joined.has(pubkey)),
    started: setup.players.every((pubkey) => joined.has(pubkey)),
    active: [true, true],
    turn: setup.white,
    last: { id: setup.id, n: 0, at: setup.createdAt },
    finished: false,
    winners: [],
    fen: START_FEN,
    seen: { [positionKey(START_FEN)]: 1 },
    plies: 0,
    drawOffer: -1,
    check: false,
  };
  return longestChain(start, children, apply);
}

/* ------------------------------- for the board ------------------------------ */

export interface BoardPiece {
  square: string;
  /** w or b, then k q r b n p: the name of its picture. */
  code: string;
}

export function piecesOf(fen: string): BoardPiece[] {
  return new Chess(fen).board().flatMap((row) => row.flatMap((piece) => (piece ? [{ square: piece.square, code: piece.color + piece.type }] : [])));
}

/** Where the piece on `square` may go, and whether a move there promotes a pawn. */
export function movesFrom(fen: string, square: string): { to: string; promotes: boolean }[] {
  const targets = new Map<string, boolean>();
  for (const move of new Chess(fen).moves({ square: square as Square, verbose: true })) targets.set(move.to, !!move.promotion);
  return [...targets].map(([to, promotes]) => ({ to, promotes }));
}
