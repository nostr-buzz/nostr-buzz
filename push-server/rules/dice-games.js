/**
 * Games with dice: Snakes and Ladders, Ludo and backgammon. One copy of the rules, used by the
 * app (through src/lib/games/dice.ts) and by this server, so both always agree on who won.
 *
 * Fair dice without a referee. Every player makes a secret chain of hashes before the game:
 * a random seed is hashed CHAIN_LENGTH times and only the last value (the "commit") is shown,
 * in the event that starts or joins the game. Each move then shows the value one step back in
 * the mover's chain (the "reveal"); anyone can hash it and see it matches. The dice of a move
 * come from a hash of the mover's reveal and the latest value every other player has shown.
 * So a mover cannot change their dice (their chain was fixed before the game), and cannot know
 * them before the others have moved (their values were still secret).
 *
 * This file has no imports: the caller passes `sha256` (text in, lowercase hex out) and
 * `verify` (checks an event's signature).
 */

export const GAME_KIND = 8193;
export const SNAKES = 'snakes-v1';
export const LUDO = 'ludo-v1';
export const BACKGAMMON = 'backgammon-v1';
/** After a day without a move, another player may skip the one who is stuck (they leave the game). */
export const TIMEOUT_SECONDS = 24 * 60 * 60;
/** Events beyond this are ignored. */
export const MAX_GAME_EVENTS = 400;
/** Values in each player's chain: more than the moves one player can make in a game. */
export const CHAIN_LENGTH = 400;

const HEX64 = /^[0-9a-f]{64}$/;
const tagOf = (event, name) => event.tags.find(([key]) => key === name)?.[1];

/** Value `index` of the chain that ends in `seed` (index 0 is the commit, CHAIN_LENGTH the seed). */
export function chainValue(seed, index, sha256) {
  let value = seed;
  for (let i = CHAIN_LENGTH; i > index; i--) value = sha256(value);
  return value;
}

/** `count` dice from a hash. Bytes of 252 and up are skipped, so every face is equally likely. */
export function diceFrom(hex, count) {
  const dice = [];
  for (let i = 0; i < 64 && dice.length < count; i += 2) {
    const byte = parseInt(hex.slice(i, i + 2), 16);
    if (byte < 252) dice.push((byte % 6) + 1);
  }
  while (dice.length < count) dice.push(1);
  return dice;
}

/* --------------------------- Snakes and Ladders --------------------------- */

export const SNAKES_END = 100;
/** Where a square sends a piece: up a ladder or down a snake. */
export const SNAKES_JUMPS = {
  3: 22, 8: 30, 15: 44, 27: 56, 38: 59, 50: 69, 63: 82, 72: 91,
  17: 5, 34: 12, 48: 29, 58: 37, 67: 46, 79: 41, 88: 53, 94: 71, 99: 61,
};

const snakes = {
  players: [2, 4],
  initial: players => ({ pos: players.map(() => 0) }),
  /** A turn is only a roll: there is nothing to choose. */
  move(board, by, m, rand) {
    if (m !== '') return;
    const [die] = diceFrom(rand, 1);
    const from = board.pos[by];
    // Reaching the last square or rolling past it wins: no exact roll is needed.
    const landed = Math.min(SNAKES_END, from + die);
    const to = SNAKES_JUMPS[landed] ?? landed;
    const pos = board.pos.map((value, index) => (index === by ? to : value));
    return { board: { pos }, roll: { dice: [die], from, landed, to }, won: to === SNAKES_END, again: die === 6 };
  },
  leave: board => board,
};

/* ----------------------------------- Ludo ---------------------------------- */

export const LUDO_TRACK = 52;
/** A piece's place: -1 at home base, 0 to 50 on the shared track (from its own start), 51 to 55 on its own last stretch, 56 finished. */
export const LUDO_DONE = 56;
/** Track squares (counted from the first seat's start) where a piece cannot be captured. */
export const LUDO_SAFE = [0, 8, 13, 21, 26, 34, 39, 47];
/** Pieces per player: two, so a game of four people stays well under the limit of steps. */
export const LUDO_TOKENS = 2;
const LUDO_HOME = Array(LUDO_TOKENS).fill(-1);
const LUDO_INDEXES = LUDO_HOME.map((_, index) => index);

/** The seat (0 to 3, clockwise) of each player: two players sit opposite each other. */
export const ludoSeats = count => (count === 2 ? [0, 2] : [0, 1, 2, 3].slice(0, count));
/** The shared-track square of a piece at `pos` (0 to 50) for a seat. */
export const ludoSquare = (seat, pos) => (seat * 13 + pos) % LUDO_TRACK;

/** Where the piece `token` of player `by` lands with `die`, or undefined if it cannot move. */
export function ludoTarget(board, by, token, die) {
  const pos = board.tokens[by]?.[token];
  if (pos === undefined || pos === LUDO_DONE) return;
  if (pos === -1) return die === 6 ? 0 : undefined;
  return pos + die <= LUDO_DONE ? pos + die : undefined;
}

/** The pieces player `by` may move with `die`. */
export const ludoMovable = (board, by, die) => LUDO_INDEXES.filter(token => ludoTarget(board, by, token, die) !== undefined);

const ludo = {
  players: [2, 4],
  initial: players => ({ tokens: players.map(() => [...LUDO_HOME]) }),
  /** `m` is the piece to move (0 or 1), or `pass` when none can move. */
  move(board, by, m, rand, count) {
    const [die] = diceFrom(rand, 1);
    const movable = ludoMovable(board, by, die);
    if (m === 'pass') {
      if (movable.length) return;
      return { board, roll: { dice: [die] }, won: false, again: die === 6 };
    }
    if (!/^[01]$/.test(m)) return;
    const token = Number(m);
    if (!movable.includes(token)) return;
    const seats = ludoSeats(count);
    const from = board.tokens[by][token];
    const to = ludoTarget(board, by, token, die);
    const tokens = board.tokens.map(list => [...list]);
    tokens[by][token] = to;
    const captured = [];
    if (to <= 50) {
      const square = ludoSquare(seats[by], to);
      if (!LUDO_SAFE.includes(square)) {
        tokens.forEach((list, other) => {
          if (other === by) return;
          list.forEach((pos, index) => {
            if (pos >= 0 && pos <= 50 && ludoSquare(seats[other], pos) === square) {
              list[index] = -1;
              captured.push([other, index]);
            }
          });
        });
      }
    }
    return {
      board: { tokens }, roll: { dice: [die], token, from, to, captured },
      won: tokens[by].every(pos => pos === LUDO_DONE), again: die === 6,
    };
  },
  /** A player who leaves takes their pieces off the board. */
  leave: (board, by) => ({ tokens: board.tokens.map((list, index) => (index === by ? [...LUDO_HOME] : list)) }),
};

/* -------------------------------- Backgammon ------------------------------- */

/**
 * The board: `points[i]` holds the checkers on point i + 1 as the first player counts them
 * (positive: the first player's, negative: the second's), plus each side's bar and borne-off
 * checkers. Moves are written in the mover's own count: both sides move from 24 down to 1,
 * 25 is the bar and 0 is off the board.
 */
export const BG_BAR = 25;
export const BG_OFF = 0;
const BG_START = [[24, 2], [13, 5], [8, 3], [6, 5]];

/** The index in `points` of a point in a player's own count. */
const bgIndex = (by, point) => (by === 0 ? point - 1 : 24 - point);
const bgSign = by => (by === 0 ? 1 : -1);
/** A player's checkers on a point of their own count. */
export const bgCount = (board, by, point) => Math.max(0, board.points[bgIndex(by, point)] * bgSign(by));

function bgInitial() {
  const points = Array(24).fill(0);
  for (const [point, count] of BG_START) {
    points[bgIndex(0, point)] = count;
    points[bgIndex(1, point)] = -count;
  }
  return { points, bar: [0, 0], off: [0, 0] };
}

/** The board after one checker of `by` goes from `from` with `die`, or undefined if it may not. */
function bgStep(board, by, from, die) {
  if (board.bar[by] > 0 ? from !== BG_BAR : from < 1 || from > 24 || bgCount(board, by, from) === 0) return;
  let to = from - die;
  if (to <= 0) {
    // Bearing off: every checker is home, and a higher roll only takes the rearmost checker.
    if (board.bar[by] > 0) return;
    for (let point = 7; point <= 24; point++) if (bgCount(board, by, point) > 0) return;
    if (to < 0) for (let point = from + 1; point <= 6; point++) if (bgCount(board, by, point) > 0) return;
    to = BG_OFF;
  }
  const other = 1 - by;
  const points = [...board.points];
  const bar = [...board.bar];
  const off = [...board.off];
  let hit = false;
  if (to !== BG_OFF) {
    const index = bgIndex(by, to);
    const theirs = points[index] * bgSign(other);
    if (theirs >= 2) return;
    if (theirs === 1) {
      points[index] = 0;
      bar[other]++;
      hit = true;
    }
    points[index] += bgSign(by);
  } else off[by]++;
  if (from === BG_BAR) bar[by]--;
  else points[bgIndex(by, from)] -= bgSign(by);
  return { board: { points, bar, off }, step: { from, to, hit } };
}

/**
 * Every way player `by` may play `dice` (two values): each a list of `{from, to, hit}` steps.
 * As many dice as possible must be played, and the higher one when only one can be.
 * An empty list means there is no move at all.
 */
export function bgSequences(board, by, dice) {
  const left = dice[0] === dice[1] ? [dice[0], dice[0], dice[0], dice[0]] : [...dice];
  const found = [];
  const seen = new Set();
  const walk = (now, rest, steps) => {
    let moved = false;
    for (const die of new Set(rest)) {
      const index = rest.indexOf(die);
      const after = [...rest.slice(0, index), ...rest.slice(index + 1)];
      const sources = now.bar[by] > 0 ? [BG_BAR] : Array.from({ length: 24 }, (_, i) => 24 - i);
      for (const from of sources) {
        const next = bgStep(now, by, from, die);
        if (!next) continue;
        moved = true;
        walk(next.board, after, [...steps, { ...next.step, die }]);
      }
    }
    if (!moved && steps.length) {
      const key = steps.map(step => `${step.from}/${step.to}`).join(',');
      if (!seen.has(key)) {
        seen.add(key);
        found.push(steps);
      }
    }
  };
  walk(board, left, []);
  const most = Math.max(0, ...found.map(steps => steps.length));
  let best = found.filter(steps => steps.length === most);
  if (most === 1 && dice[0] !== dice[1]) {
    const high = Math.max(dice[0], dice[1]);
    if (best.some(steps => steps[0].die === high)) best = best.filter(steps => steps[0].die === high);
  }
  return best.map(steps => steps.map(({ from, to, hit }) => ({ from, to, hit })));
}

const backgammon = {
  players: [2, 2],
  initial: bgInitial,
  /** `m` lists the checkers moved in order, as from/to pairs: `25/20,13/8`. Empty when no move is possible. */
  move(board, by, m, rand) {
    const dice = diceFrom(rand, 2);
    const options = bgSequences(board, by, dice);
    const chosen = options.find(steps => steps.map(step => `${step.from}/${step.to}`).join(',') === m);
    if (options.length === 0 ? m !== '' : !chosen) return;
    const now = chosen ? bgReplay(board, by, chosen, dice) : board;
    if (!now) return;
    return { board: now, roll: { dice, steps: chosen ?? [] }, won: now.off[by] === 15, again: false };
  },
  leave: board => board,
};

/** Apply allowed steps using the real dice, trying each remaining die for every step. */
function bgReplay(board, by, steps, dice) {
  const left = dice[0] === dice[1] ? [dice[0], dice[0], dice[0], dice[0]] : [...dice];
  const walk = (now, rest, index) => {
    if (index === steps.length) return now;
    for (const die of new Set(rest)) {
      const next = bgStep(now, by, steps[index].from, die);
      if (!next || next.step.to !== steps[index].to) continue;
      const at = rest.indexOf(die);
      const done = walk(next.board, [...rest.slice(0, at), ...rest.slice(at + 1)], index + 1);
      if (done) return done;
    }
  };
  return walk(board, left, 0);
}

/** The board after part of a turn, for showing a move while it is being made. */
export const bgPreview = (board, by, steps, dice) => bgReplay(board, by, steps, dice) ?? board;

/* ---------------------------------- games ---------------------------------- */

const GAMES = { [SNAKES]: ['snakes', snakes], [LUDO]: ['ludo', ludo], [BACKGAMMON]: ['backgammon', backgammon] };
const rulesOf = setup => GAMES[setup.tag][1];

/** What a start event sets up, or undefined when it is not a dice game. The first player's commit is in it. */
export function parseDiceStart(event) {
  if (event?.kind !== GAME_KIND || tagOf(event, 'e')) return;
  const tag = tagOf(event, 'game');
  const entry = GAMES[tag];
  if (!entry) return;
  const players = event.tags.filter(([name]) => name === 'p').map(([, value]) => value);
  const [least, most] = entry[1].players;
  if (players.length < least || players.length > most || new Set(players).size !== players.length) return;
  if (!players.every(pubkey => HEX64.test(pubkey)) || players[0] !== event.pubkey) return;
  const commit = tagOf(event, 'commit') ?? '';
  if (!HEX64.test(commit)) return;
  return { game: entry[0], tag, id: event.id, host: event.pubkey, players, commit, createdAt: event.created_at };
}

function parseAction(event, gameId) {
  if (event.kind !== GAME_KIND || tagOf(event, 'e') !== gameId) return;
  const type = tagOf(event, 'action');
  if (type === 'join') {
    const commit = tagOf(event, 'commit') ?? '';
    return HEX64.test(commit) ? { join: { id: event.id, pubkey: event.pubkey, commit, at: event.created_at } } : undefined;
  }
  const prev = tagOf(event, 'prev') ?? '';
  const n = Number(tagOf(event, 'n'));
  if (!HEX64.test(prev) || !Number.isSafeInteger(n) || n < 1) return;
  const pins = event.tags.filter(([name]) => name === 'j').map(([, value]) => value);
  if (type === 'move') {
    const reveal = tagOf(event, 'r') ?? '';
    const m = tagOf(event, 'm') ?? '';
    return HEX64.test(reveal) && m.length <= 64 ? { event, n, prev, pins, action: { type, m, reveal } } : undefined;
  }
  if (type === 'resign') return { event, n, prev, pins, action: { type } };
  if (type === 'timeout') {
    const player = tagOf(event, 'p') ?? '';
    return HEX64.test(player) ? { event, n, prev, pins, action: { type, player } } : undefined;
  }
}

function nextActive(state, from) {
  const count = state.setup.players.length;
  for (let step = 1; step <= count; step++) {
    const index = (from + step) % count;
    if (state.active[index]) return index;
  }
  return from;
}

function leave(state, index) {
  const active = state.active.map((value, i) => (i === index ? false : value));
  const left = { ...state, active, board: rulesOf(state.setup).leave(state.board, index) };
  const playing = state.setup.players.filter((_, i) => active[i]);
  if (playing.length <= 1) return { ...left, finished: true, winners: playing, end: 'left' };
  return { ...left, turn: state.turn === index ? nextActive(left, index) : state.turn };
}

/**
 * The hash a move's dice come from: the game, the step number, the mover's reveal, and the
 * latest value of every other player (their commit until they have moved).
 */
export function rollHash(state, by, reveal, sha256) {
  const others = state.setup.players.map((_, index) => (index === by ? '' : state.shown[index])).join(':');
  return sha256(`${state.setup.id}:${state.last.n + 1}:${reveal}:${others}`);
}

function apply(state, step, joins, sha256) {
  if (!state.started || state.finished || step.n !== state.last.n + 1 || step.prev !== state.last.id) return;
  const { players } = state.setup;
  const by = players.indexOf(step.event.pubkey);
  if (by === -1 || !state.active[by]) return;
  let now = state;
  if (!state.begun) {
    // The first step is the first player's, and fixes which join (and so which commit) counts for the others.
    if (by !== 0 || step.action.type === 'timeout' || step.pins.length !== players.length - 1) return;
    const shown = [state.setup.commit];
    for (let index = 1; index < players.length; index++) {
      const join = joins.get(step.pins[index - 1]);
      if (!join || join.pubkey !== players[index]) return;
      shown.push(join.commit);
    }
    now = { ...state, begun: true, shown };
  }
  const last = { id: step.event.id, n: step.n, at: step.event.created_at };
  const { action } = step;
  if (action.type === 'resign') return leave({ ...now, last }, by);
  if (action.type === 'timeout') {
    if (by === now.turn || action.player !== players[now.turn] || step.event.created_at < now.last.at + TIMEOUT_SECONDS) return;
    return leave({ ...now, last }, now.turn);
  }
  if (by !== now.turn || sha256(action.reveal) !== now.shown[by]) return;
  const rand = rollHash(now, by, action.reveal, sha256);
  const result = rulesOf(now.setup).move(now.board, by, action.m, rand, players.length);
  if (!result) return;
  const next = {
    ...now, last, board: result.board, roll: { by, ...result.roll },
    shown: now.shown.map((value, index) => (index === by ? action.reveal : value)),
    moves: now.moves.map((value, index) => (index === by ? value + 1 : value)),
    plies: now.plies + 1,
  };
  if (result.won) return { ...next, finished: true, winners: [players[by]], end: 'won' };
  return { ...next, turn: result.again ? by : nextActive(next, by) };
}

/**
 * Replay a game from its events (start excluded). Events that fail `verify`, belong to someone
 * else, or break the rules are ignored; the longest valid line of steps is the game.
 */
export function replayDice(setup, events, { verify, sha256 }) {
  const joins = new Map();
  const children = new Map();
  const seen = new Set();
  for (const event of events.slice(0, MAX_GAME_EVENTS)) {
    if (seen.has(event.id) || !setup.players.includes(event.pubkey)) continue;
    seen.add(event.id);
    const parsed = parseAction(event, setup.id);
    if (!parsed || !verify(event)) continue;
    if (parsed.join) {
      if (parsed.join.pubkey !== setup.host) joins.set(parsed.join.id, parsed.join);
    } else children.set(parsed.prev, [...(children.get(parsed.prev) ?? []), parsed]);
  }
  // Until the first step fixes them, each player's earliest join counts (lower id first on a tie).
  const earliest = setup.players.map((pubkey, index) => {
    if (index === 0) return undefined;
    return [...joins.values()].filter(join => join.pubkey === pubkey).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))[0];
  });
  const started = earliest.every((join, index) => index === 0 || join);
  const start = {
    setup,
    joined: setup.players.filter((_, index) => index === 0 || earliest[index]),
    started,
    begun: false,
    pins: started ? earliest.slice(1).map(join => join.id) : [],
    shown: setup.players.map((_, index) => (index === 0 ? setup.commit : earliest[index]?.commit ?? '')),
    moves: setup.players.map(() => 0),
    active: setup.players.map(() => true),
    turn: 0,
    last: { id: setup.id, n: 0, at: setup.createdAt },
    finished: false,
    winners: [],
    board: rulesOf(setup).initial(setup.players),
    plies: 0,
  };
  const best = state => {
    let chosen = state;
    const options = [...(children.get(state.last.id) ?? [])].sort((a, b) => (a.event.id < b.event.id ? -1 : 1));
    for (const step of options) {
      const next = apply(state, step, joins, sha256);
      if (!next) continue;
      const end = best(next);
      if (end.last.n > chosen.last.n) chosen = end;
    }
    return chosen;
  };
  return best(start);
}

/** Templates (unsigned events) for a dice game. `sealed` is the seed, encrypted to its owner. */
const now = () => Math.floor(Date.now() / 1000);
const NAMES = { [SNAKES]: 'Snakes and Ladders', [LUDO]: 'Ludo', [BACKGAMMON]: 'backgammon' };

export function diceStartTemplate(tag, host, others, commit, sealed) {
  const players = [host, ...others.filter(pubkey => pubkey !== host)];
  return {
    kind: GAME_KIND, content: '', created_at: now(),
    tags: [['game', tag], ...players.map(pubkey => ['p', pubkey]), ['commit', commit], ['seed', sealed], ['alt', `A game of ${NAMES[tag]} on nostr.buzz`]],
  };
}

export function diceJoinTemplate(setup, commit, sealed) {
  return {
    kind: GAME_KIND, content: '', created_at: now(),
    tags: [['e', setup.id], ['action', 'join'], ['commit', commit], ['seed', sealed], ['alt', `Joining a game of ${NAMES[setup.tag]} on nostr.buzz`]],
  };
}

/** The next step after the state's last one. A move needs the mover's next reveal. */
export function diceStepTemplate(state, action) {
  const tags = [['e', state.setup.id], ['action', action.type], ['prev', state.last.id], ['n', String(state.last.n + 1)]];
  if (action.type === 'move') tags.push(['m', action.m], ['r', action.reveal]);
  if (action.type === 'timeout') tags.push(['p', action.player]);
  if (!state.begun) for (const id of state.pins) tags.push(['j', id]);
  tags.push(['alt', `A move in a game of ${NAMES[state.setup.tag]} on nostr.buzz`]);
  return { kind: GAME_KIND, content: '', created_at: now(), tags };
}
