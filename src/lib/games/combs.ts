/**
 * Combs: a honeycomb game for 2 to 4 people. Players take turns drawing one wall of the
 * board; whoever closes the last wall of a cell fills it with their honey and goes again.
 * When every wall is drawn, the most cells wins.
 *
 * Every step is a signed Nostr event (kind 8193), so anyone can replay a game and check who
 * won. Moves form a chain: each names the one before it (`prev`) and its number (`n`). The
 * longest valid chain is the game; a player can't rewrite it without the others' signatures.
 * The same rules run on the nostr.buzz server (push-server/games.js), which awards points.
 */
import type { NostrEvent } from '@nostrify/nostrify';

import { longestChain } from '@/lib/games/chain';

export const GAME_KIND = 8193;
export const COMBS = 'combs-v1';
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
/** After a day without a move, another player may skip the one who is stuck (they leave the game). */
export const TIMEOUT_SECONDS = 24 * 60 * 60;
/** Where every game is published and read. The server reads the same ones. */
export const GAME_RELAYS = ['wss://relay.damus.io/', 'wss://nos.lol/', 'wss://relay.primal.net/', 'wss://relay.ditto.pub/'];
/** Events beyond this are ignored: a real game needs far fewer. */
export const MAX_GAME_EVENTS = 400;
/** Player colours, in turn order. Cells also carry the player's number, so colour is never the only clue. */
export const PLAYER_COLORS = ['#f59e0b', '#0ea5e9', '#d946ef', '#10b981'];

const HEX64 = /^[0-9a-f]{64}$/;
/** Axial neighbours, in screen terms: east, then turning counterclockwise by 60 degrees. */
const DIRECTIONS: readonly (readonly [number, number])[] = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

export interface Board {
  radius: number;
  /** Axial coordinates [q, r], row by row. */
  cells: [number, number][];
  /** Each wall: the cell it was found from, the direction it faces, and the one or two cells it closes. */
  edges: { cell: number; dir: number; cells: number[] }[];
  /** cell -> its six walls by direction. */
  cellEdges: number[][];
}

const boards = new Map<number, Board>();

/** The board for a radius (1: 7 cells and 30 walls, 2: 19 cells and 72 walls). */
export function makeBoard(radius: number): Board {
  const known = boards.get(radius);
  if (known) return known;
  const cells: [number, number][] = [];
  for (let r = -radius; r <= radius; r++) {
    for (let q = -radius; q <= radius; q++) if (Math.abs(q + r) <= radius) cells.push([q, r]);
  }
  const index = new Map(cells.map(([q, r], i) => [`${q},${r}`, i]));
  const edges: Board['edges'] = [];
  const cellEdges = cells.map(() => [-1, -1, -1, -1, -1, -1]);
  cells.forEach(([q, r], i) => {
    for (let dir = 0; dir < 6; dir++) {
      if (cellEdges[i][dir] !== -1) continue;
      const next = index.get(`${q + DIRECTIONS[dir][0]},${r + DIRECTIONS[dir][1]}`);
      const id = edges.length;
      edges.push({ cell: i, dir, cells: next === undefined ? [i] : [i, next] });
      cellEdges[i][dir] = id;
      if (next !== undefined) cellEdges[next][(dir + 3) % 6] = id;
    }
  });
  const board = { radius, cells, edges, cellEdges };
  boards.set(radius, board);
  return board;
}

/** Board size for a number of players. */
export const radiusFor = (players: number) => (players <= 2 ? 1 : 2);

/* --------------------------------- events --------------------------------- */

const tagOf = (event: Pick<NostrEvent, 'tags'>, name: string) => event.tags.find(([key]) => key === name)?.[1];

export interface GameSetup {
  id: string;
  host: string;
  /** In turn order; the host is first. */
  players: string[];
  radius: number;
  createdAt: number;
}

export function parseStart(event: NostrEvent): GameSetup | undefined {
  if (event.kind !== GAME_KIND || tagOf(event, 'game') !== COMBS || tagOf(event, 'e')) return undefined;
  const players = event.tags.filter(([name]) => name === 'p').map(([, value]) => value);
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS || new Set(players).size !== players.length) return undefined;
  if (!players.every((pubkey) => HEX64.test(pubkey)) || players[0] !== event.pubkey) return undefined;
  const radius = Number(tagOf(event, 'size'));
  if (radius !== 1 && radius !== 2) return undefined;
  return { id: event.id, host: event.pubkey, players, radius, createdAt: event.created_at };
}

export type GameAction =
  | { type: 'join' }
  | { type: 'edge'; edge: number }
  | { type: 'resign' }
  | { type: 'timeout'; player: string };

interface Step {
  event: NostrEvent;
  n: number;
  prev: string;
  action: Exclude<GameAction, { type: 'join' }>;
}

/** A join or a chain step of game `gameId`, or undefined when the event is not one. */
function parseAction(event: NostrEvent, gameId: string): { join: true } | Step | undefined {
  if (event.kind !== GAME_KIND || tagOf(event, 'e') !== gameId) return undefined;
  const type = tagOf(event, 'action');
  if (type === 'join') return { join: true };
  const prev = tagOf(event, 'prev') ?? '';
  const n = Number(tagOf(event, 'n'));
  if (!HEX64.test(prev) || !Number.isSafeInteger(n) || n < 1) return undefined;
  if (type === 'edge') {
    const edge = Number(tagOf(event, 'edge'));
    if (!Number.isSafeInteger(edge) || edge < 0) return undefined;
    return { event, n, prev, action: { type: 'edge', edge } };
  }
  if (type === 'resign') return { event, n, prev, action: { type: 'resign' } };
  if (type === 'timeout') {
    const player = tagOf(event, 'p') ?? '';
    return HEX64.test(player) ? { event, n, prev, action: { type: 'timeout', player } } : undefined;
  }
  return undefined;
}

type Template = Pick<NostrEvent, 'kind' | 'content' | 'tags' | 'created_at'>;
const now = () => Math.floor(Date.now() / 1000);

export function startTemplate(host: string, others: string[]): Template {
  const players = [host, ...others.filter((pubkey) => pubkey !== host)];
  return {
    kind: GAME_KIND,
    content: '',
    created_at: now(),
    tags: [
      ['game', COMBS],
      ['size', String(radiusFor(players.length))],
      ...players.map((pubkey) => ['p', pubkey]),
      ['alt', 'A game of Combs on nostr.buzz'],
    ],
  };
}

/** A join, or the next step after `last` (`n` = its number + 1). */
export function actionTemplate(gameId: string, action: GameAction, last?: { id: string; n: number }): Template {
  const tags = [['e', gameId], ['action', action.type]];
  if (action.type !== 'join') {
    if (!last) throw new Error('A move needs the one before it.');
    tags.push(['prev', last.id], ['n', String(last.n + 1)]);
    if (action.type === 'edge') tags.push(['edge', String(action.edge)]);
    if (action.type === 'timeout') tags.push(['p', action.player]);
  }
  tags.push(['alt', 'A move in a game of Combs on nostr.buzz']);
  return { kind: GAME_KIND, content: '', created_at: now(), tags };
}

/* ---------------------------------- replay --------------------------------- */

export interface GameState {
  setup: GameSetup;
  /** Players who said yes. The game starts when everyone has. */
  joined: string[];
  started: boolean;
  /** Who drew each wall (player index), or -1. */
  drawnBy: number[];
  /** Whose honey fills each cell (player index), or -1. */
  owner: number[];
  /** Cells per player. */
  scores: number[];
  /** False once a player left or was skipped. */
  active: boolean[];
  /** Whose turn it is (player index). */
  turn: number;
  /** The last step of the chain: what the next one must name. */
  last: { id: string; n: number; at: number; edge?: number };
  finished: boolean;
  /** Most cells among those still playing, or the one left. Empty until finished. */
  winners: string[];
}

function initial(setup: GameSetup, joined: string[]): GameState {
  const board = makeBoard(setup.radius);
  return {
    setup,
    joined,
    started: setup.players.every((pubkey) => joined.includes(pubkey)),
    drawnBy: board.edges.map(() => -1),
    owner: board.cells.map(() => -1),
    scores: setup.players.map(() => 0),
    active: setup.players.map(() => true),
    turn: 0,
    last: { id: setup.id, n: 0, at: setup.createdAt },
    finished: false,
    winners: [],
  };
}

function nextActive(state: GameState, from: number): number {
  const count = state.setup.players.length;
  for (let step = 1; step <= count; step++) {
    const index = (from + step) % count;
    if (state.active[index]) return index;
  }
  return from;
}

function finish(state: GameState): GameState {
  const playing = state.setup.players.filter((_, index) => state.active[index]);
  if (playing.length <= 1) return { ...state, finished: true, winners: playing };
  if (!state.drawnBy.every((by) => by !== -1)) return state;
  const best = Math.max(...state.scores.filter((_, index) => state.active[index]));
  return { ...state, finished: true, winners: state.setup.players.filter((_, index) => state.active[index] && state.scores[index] === best) };
}

function leave(state: GameState, index: number): GameState {
  const active = state.active.map((value, i) => (i === index ? false : value));
  const left = { ...state, active };
  return finish({ ...left, turn: state.turn === index ? nextActive(left, index) : state.turn });
}

/** The state after one step, or undefined if the step breaks the rules. */
function apply(state: GameState, step: Step): GameState | undefined {
  if (!state.started || state.finished || step.n !== state.last.n + 1 || step.prev !== state.last.id) return undefined;
  const { players } = state.setup;
  const by = players.indexOf(step.event.pubkey);
  if (by === -1 || !state.active[by]) return undefined;
  const last = { id: step.event.id, n: step.n, at: step.event.created_at };
  const action = step.action;
  if (action.type === 'resign') return leave({ ...state, last }, by);
  if (action.type === 'timeout') {
    if (by === state.turn || action.player !== players[state.turn] || step.event.created_at < state.last.at + TIMEOUT_SECONDS) return undefined;
    return leave({ ...state, last }, state.turn);
  }
  const board = makeBoard(state.setup.radius);
  if (by !== state.turn || action.edge >= board.edges.length || state.drawnBy[action.edge] !== -1) return undefined;
  const drawnBy = [...state.drawnBy];
  drawnBy[action.edge] = by;
  const owner = [...state.owner];
  const scores = [...state.scores];
  let claimed = false;
  for (const cell of board.edges[action.edge].cells) {
    if (board.cellEdges[cell].every((edge) => drawnBy[edge] !== -1)) {
      owner[cell] = by;
      scores[by]++;
      claimed = true;
    }
  }
  const next = { ...state, drawnBy, owner, scores, last: { ...last, edge: action.edge } };
  return finish({ ...next, turn: claimed ? by : nextActive(next, by) });
}

/**
 * Replay a game from its events (start excluded). `verify` checks signatures; events that fail
 * it, belong to someone else, or break the rules are ignored.
 */
export function replayGame(setup: GameSetup, events: readonly NostrEvent[], verify: (event: NostrEvent) => boolean): GameState {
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
  return longestChain(initial(setup, setup.players.filter((pubkey) => joined.has(pubkey))), children, apply);
}

/* ------------------------------ chat invitation ---------------------------- */

const INVITE_LINE = /^buzz-game-v1:([0-9a-f]{64})$/;

/** The chat message that brings a game to a chat: readable in any app, with a line this app reads. */
export function gameInviteText(gameId: string, game: keyof typeof INVITE_NAMES = 'combs'): string {
  return `${INVITE_NAMES[game]} on nostr.buzz\nbuzz-game-v1:${gameId}`;
}

const INVITE_NAMES = {
  combs: "🐝 Let's play Combs",
  chess: "♟️ Let's play chess",
  backgammon: "🎲 Let's play backgammon",
  ludo: "🎲 Let's play Ludo",
  snakes: "🐍 Let's play Snakes and Ladders",
  hokm: "🃏 Let's play Hokm",
};

/** A short line for the chat list: the game's mark and name. */
export function gameInvitePreview(content: string): string {
  const match = /^(\S+) Let's play (.+) on nostr\.buzz$/.exec(content.split('\n')[0]);
  return match ? `${match[1]} ${match[2][0].toUpperCase()}${match[2].slice(1)}` : '🐝 Combs';
}

/** Which game an invite is for, from its readable line (Combs when it names none this app knows). */
export function invitedGame(content: string): keyof typeof INVITE_NAMES {
  // Matched by its words, not its mark, so an invite sent with an older mark still names its game.
  const words = (text: string) => text.replace(/^\S+ /, '');
  const line = words(content.split('\n')[0]);
  const known = (Object.keys(INVITE_NAMES) as (keyof typeof INVITE_NAMES)[]).find((game) => line === `${words(INVITE_NAMES[game])} on nostr.buzz`);
  return known ?? 'combs';
}

export function parseGameInvite(content: string): string | undefined {
  if (content.length > 300) return undefined;
  const lines = content.trim().split('\n');
  return INVITE_LINE.exec(lines[lines.length - 1] ?? '')?.[1];
}
