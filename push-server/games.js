/**
 * Game points (Combs and chess). Games are public signed events (kind 8193); this server replays one, checks
 * who won, and awards points: the winners a fixed amount, and a loser who zapped a winner points
 * for the zap. Totals are published as NIP-85 assertions (kind 30382) by a key of their own.
 *
 * The rules mirror src/lib/games/combs.ts and src/lib/games/chess.ts. Keep them in step.
 */
import { closeSync, openSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Chess } from 'chess.js';
import * as nip44 from 'nostr-tools/nip44';
import { parseDiceStart, replayDice } from './rules/dice-games.js';
import { FIRST_CARDS, fullDeck, handOf, parseHokmStart, replayHokm } from './rules/hokm.js';
import { decode } from 'light-bolt11-decoder';
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';

export const GAME_KIND = 8193;
export const COMBS = 'combs-v1';
export const CHESS = 'chess-v1';
export const TIMEOUT_SECONDS = 24 * 60 * 60;
export const GAME_RELAYS = ['wss://relay.damus.io/', 'wss://nos.lol/', 'wss://relay.primal.net/', 'wss://relay.ditto.pub/'];
export const MAX_GAME_EVENTS = 400;

export const WIN_POINTS = 10;
export const MIN_ZAP_SATS = 21;
export const ZAP_POINTS_CAP = 10;
/** Awards of one kind between the same two people per UTC day. */
export const PAIR_DAILY_CAP = 3;
/** A trust rank (NIP-85, Brainstorm) the other side needs before points count. */
export const TRUST_MIN_RANK = 10;
/** Walls drawn before a game that ended by leaving can earn anything. */
export const MIN_WALLS = 4;
/** Moves made (each player's counted) before a game other than Combs that ended by leaving can earn anything. */
export const MIN_PLIES = 8;
export const BRAINSTORM = { pubkey: '78ed0837eba0ba244384195ce41d2a21575476a8e99e43f02d6e9729860e29e6', relay: 'wss://nip85.brainstorm.world/' };

const HEX64 = /^[0-9a-f]{64}$/;
const DIRECTIONS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const PROFILE_AT = 1796860800;

export const zapPoints = sats => (sats < MIN_ZAP_SATS ? 0 : Math.min(ZAP_POINTS_CAP, Math.floor(sats / MIN_ZAP_SATS)));

/** The key that signs point assertions, derived from the zap receipt key (NIP-85: one key per algorithm). */
export function gamesKey(zapKey) {
  return Uint8Array.from(createHmac('sha256', Buffer.from(zapKey)).update('nostr.buzz/games/v1').digest());
}

/* ---------------------------------- rules ---------------------------------- */

const boards = new Map();
export function makeBoard(radius) {
  if (boards.has(radius)) return boards.get(radius);
  const cells = [];
  for (let r = -radius; r <= radius; r++) for (let q = -radius; q <= radius; q++) if (Math.abs(q + r) <= radius) cells.push([q, r]);
  const index = new Map(cells.map(([q, r], i) => [`${q},${r}`, i]));
  const edges = [];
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

const tagOf = (event, name) => event.tags.find(([key]) => key === name)?.[1];

const sha256Hex = text => createHash('sha256').update(text).digest('hex');

export function parseStart(event) {
  const shared = parseDiceStart(event) ?? parseHokmStart(event);
  if (shared) return shared;
  if (event?.kind === GAME_KIND && tagOf(event, 'game') === CHESS) return parseChessStart(event);
  if (event?.kind !== GAME_KIND || tagOf(event, 'game') !== COMBS || tagOf(event, 'e')) return;
  const players = event.tags.filter(([name]) => name === 'p').map(([, value]) => value);
  if (players.length < 2 || players.length > 4 || new Set(players).size !== players.length) return;
  if (!players.every(pubkey => HEX64.test(pubkey)) || players[0] !== event.pubkey) return;
  const radius = Number(tagOf(event, 'size'));
  if (radius !== 1 && radius !== 2) return;
  return { game: 'combs', id: event.id, host: event.pubkey, players, radius, createdAt: event.created_at };
}

function parseAction(event, gameId) {
  if (event.kind !== GAME_KIND || tagOf(event, 'e') !== gameId) return;
  const type = tagOf(event, 'action');
  if (type === 'join') return { join: true };
  const prev = tagOf(event, 'prev') ?? '';
  const n = Number(tagOf(event, 'n'));
  if (!HEX64.test(prev) || !Number.isSafeInteger(n) || n < 1) return;
  if (type === 'edge') {
    const edge = Number(tagOf(event, 'edge'));
    if (!Number.isSafeInteger(edge) || edge < 0) return;
    return { event, n, prev, action: { type, edge } };
  }
  if (type === 'resign') return { event, n, prev, action: { type } };
  if (type === 'timeout') {
    const player = tagOf(event, 'p') ?? '';
    return HEX64.test(player) ? { event, n, prev, action: { type, player } } : undefined;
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

function finish(state) {
  const playing = state.setup.players.filter((_, index) => state.active[index]);
  if (playing.length <= 1) return { ...state, finished: true, winners: playing };
  if (!state.drawnBy.every(by => by !== -1)) return state;
  const best = Math.max(...state.scores.filter((_, index) => state.active[index]));
  return { ...state, finished: true, winners: state.setup.players.filter((_, index) => state.active[index] && state.scores[index] === best) };
}

function leave(state, index) {
  const left = { ...state, active: state.active.map((value, i) => (i === index ? false : value)) };
  return finish({ ...left, turn: state.turn === index ? nextActive(left, index) : state.turn });
}

function apply(state, step) {
  if (!state.started || state.finished || step.n !== state.last.n + 1 || step.prev !== state.last.id) return;
  const { players } = state.setup;
  const by = players.indexOf(step.event.pubkey);
  if (by === -1 || !state.active[by]) return;
  const last = { id: step.event.id, n: step.n, at: step.event.created_at };
  const { action } = step;
  if (action.type === 'resign') return leave({ ...state, last }, by);
  if (action.type === 'timeout') {
    if (by === state.turn || action.player !== players[state.turn] || step.event.created_at < state.last.at + TIMEOUT_SECONDS) return;
    return leave({ ...state, last }, state.turn);
  }
  const board = makeBoard(state.setup.radius);
  if (by !== state.turn || action.edge >= board.edges.length || state.drawnBy[action.edge] !== -1) return;
  const drawnBy = [...state.drawnBy];
  drawnBy[action.edge] = by;
  const owner = [...state.owner];
  const scores = [...state.scores];
  let claimed = false;
  for (const cell of board.edges[action.edge].cells) {
    if (board.cellEdges[cell].every(edge => drawnBy[edge] !== -1)) {
      owner[cell] = by;
      scores[by]++;
      claimed = true;
    }
  }
  const next = { ...state, drawnBy, owner, scores, last: { ...last, edge: action.edge } };
  return finish({ ...next, turn: claimed ? by : nextActive(next, by) });
}

/** `dealer`: this server's games key, which deals the cards of a game of Hokm. */
export function replayGame(setup, events, verify, dealer) {
  if (setup.game === 'chess') return replayChess(setup, events, verify);
  if (setup.game === 'hokm') return replayHokm(setup, events, { verify, sha256: sha256Hex, dealer });
  if (setup.tag) return replayDice(setup, events, { verify, sha256: sha256Hex });
  const joined = new Set([setup.host]);
  const children = new Map();
  const seen = new Set();
  for (const event of events.slice(0, MAX_GAME_EVENTS)) {
    if (seen.has(event.id) || !setup.players.includes(event.pubkey)) continue;
    seen.add(event.id);
    const parsed = parseAction(event, setup.id);
    if (!parsed || !verify(event)) continue;
    if (parsed.join) joined.add(event.pubkey);
    else children.set(parsed.prev, [...(children.get(parsed.prev) ?? []), parsed]);
  }
  const board = makeBoard(setup.radius);
  const best = state => {
    let chosen = state;
    const options = [...(children.get(state.last.id) ?? [])].sort((a, b) => (a.event.id < b.event.id ? -1 : 1));
    for (const step of options) {
      const next = apply(state, step);
      if (!next) continue;
      const end = best(next);
      if (end.last.n > chosen.last.n) chosen = end;
    }
    return chosen;
  };
  const players = setup.players.filter(pubkey => joined.has(pubkey));
  return best({
    setup, joined: players, started: setup.players.every(pubkey => joined.has(pubkey)),
    drawnBy: board.edges.map(() => -1), owner: board.cells.map(() => -1), scores: setup.players.map(() => 0),
    active: setup.players.map(() => true), turn: 0, last: { id: setup.id, n: 0, at: setup.createdAt },
    finished: false, winners: [],
  });
}

/* ---------------------------------- chess ---------------------------------- */

const MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function parseChessStart(event) {
  if (tagOf(event, 'e')) return;
  const players = event.tags.filter(([name]) => name === 'p').map(([, value]) => value);
  if (players.length !== 2 || players[0] === players[1] || !players.every(pubkey => HEX64.test(pubkey))) return;
  if (players[0] !== event.pubkey || !HEX64.test(event.id)) return;
  return { game: 'chess', id: event.id, host: event.pubkey, players, white: parseInt(event.id[63], 16) % 2, createdAt: event.created_at };
}

function parseChessAction(event, gameId) {
  if (event.kind !== GAME_KIND || tagOf(event, 'e') !== gameId) return;
  const type = tagOf(event, 'action');
  if (type === 'join') return { join: true };
  const prev = tagOf(event, 'prev') ?? '';
  const n = Number(tagOf(event, 'n'));
  if (!HEX64.test(prev) || !Number.isSafeInteger(n) || n < 1) return;
  if (type === 'move') {
    const move = tagOf(event, 'move') ?? '';
    return MOVE.test(move) ? { event, n, prev, action: { type, move } } : undefined;
  }
  if (type === 'resign' || type === 'draw') return { event, n, prev, action: { type } };
  if (type === 'timeout') {
    const player = tagOf(event, 'p') ?? '';
    return HEX64.test(player) ? { event, n, prev, action: { type, player } } : undefined;
  }
}

const positionKey = fen => fen.split(' ').slice(0, 4).join(' ');

function chessLeave(state, index) {
  return {
    ...state, active: state.active.map((value, i) => (i === index ? false : value)),
    finished: true, winners: [state.setup.players[1 - index]], end: 'left',
  };
}

function applyChess(state, step) {
  if (!state.started || state.finished || step.n !== state.last.n + 1 || step.prev !== state.last.id) return;
  const { players } = state.setup;
  const by = players.indexOf(step.event.pubkey);
  if (by === -1) return;
  const next = { ...state, last: { id: step.event.id, n: step.n, at: step.event.created_at } };
  const { action } = step;
  if (action.type === 'resign') return chessLeave(next, by);
  if (action.type === 'timeout') {
    if (by === state.turn || action.player !== players[state.turn] || step.event.created_at < state.last.at + TIMEOUT_SECONDS) return;
    return chessLeave(next, state.turn);
  }
  if (action.type === 'draw') {
    if (state.drawOffer === by) return;
    if (state.drawOffer === -1) return { ...next, drawOffer: by };
    return { ...next, drawOffer: -1, finished: true, winners: [...players], end: 'agreed' };
  }
  if (by !== state.turn) return;
  const chess = new Chess(state.fen);
  try {
    const made = chess.move({ from: action.move.slice(0, 2), to: action.move.slice(2, 4), promotion: action.move[4] });
    if ((made.promotion ?? '') !== (action.move[4] ?? '')) return;
  } catch {
    return;
  }
  const fen = chess.fen();
  const key = positionKey(fen);
  const seen = { ...state.seen, [key]: (state.seen[key] ?? 0) + 1 };
  const end = chess.isCheckmate() ? 'checkmate'
    : chess.isStalemate() ? 'stalemate'
    : chess.isInsufficientMaterial() ? 'material'
    : seen[key] >= 3 ? 'repetition'
    : chess.isDrawByFiftyMoves() ? 'fifty'
    : undefined;
  return {
    ...next, fen, seen, plies: state.plies + 1, drawOffer: -1,
    turn: fen.split(' ')[1] === 'w' ? state.setup.white : 1 - state.setup.white,
    finished: !!end,
    winners: !end ? [] : end === 'checkmate' ? [players[by]] : [...players],
    end,
  };
}

function replayChess(setup, events, verify) {
  const joined = new Set([setup.host]);
  const children = new Map();
  const seen = new Set();
  for (const event of events.slice(0, MAX_GAME_EVENTS)) {
    if (seen.has(event.id) || !setup.players.includes(event.pubkey)) continue;
    seen.add(event.id);
    const parsed = parseChessAction(event, setup.id);
    if (!parsed || !verify(event)) continue;
    if (parsed.join) joined.add(event.pubkey);
    else children.set(parsed.prev, [...(children.get(parsed.prev) ?? []), parsed]);
  }
  const best = state => {
    let chosen = state;
    const options = [...(children.get(state.last.id) ?? [])].sort((a, b) => (a.event.id < b.event.id ? -1 : 1));
    for (const step of options) {
      const next = applyChess(state, step);
      if (!next) continue;
      const end = best(next);
      if (end.last.n > chosen.last.n) chosen = end;
    }
    return chosen;
  };
  return best({
    setup, joined: setup.players.filter(pubkey => joined.has(pubkey)), started: setup.players.every(pubkey => joined.has(pubkey)),
    active: [true, true], turn: setup.white, last: { id: setup.id, n: 0, at: setup.createdAt },
    finished: false, winners: [], fen: START_FEN, seen: { [positionKey(START_FEN)]: 1 }, plies: 0, drawOffer: -1,
  });
}

/** Whether a finished game was played far enough to earn points. */
export function playedEnough(state) {
  if (state.setup.game !== 'combs') return state.end !== 'left' || state.plies >= MIN_PLIES;
  const walls = state.drawnBy.filter(by => by !== -1).length;
  return walls === state.drawnBy.length || walls >= MIN_WALLS;
}

/* ----------------------------------- zaps ---------------------------------- */

/**
 * Sats `loser` zapped `winner` for this game, when the receipt is signed by the winner's own
 * Lightning service (`issuer`, its NIP-57 nostrPubkey) and everything in it matches.
 */
export function gameZap(receipt, { gameId, winner, loser, issuer, verify }) {
  try {
    if (receipt?.kind !== 9735 || !HEX64.test(issuer ?? '') || receipt.pubkey !== issuer || tagOf(receipt, 'p') !== winner || !verify(receipt)) return 0;
    const raw = tagOf(receipt, 'description');
    if (!raw || Buffer.byteLength(raw) > 8192) return 0;
    const request = JSON.parse(raw);
    if (request?.kind !== 9734 || request.pubkey !== loser || tagOf(request, 'p') !== winner || tagOf(request, 'e') !== gameId || !verify(request)) return 0;
    if (receipt.tags.some(t => t[0] === 'P') && tagOf(receipt, 'P') !== loser) return 0;
    const invoice = tagOf(receipt, 'bolt11');
    if (!invoice || invoice.length > 16384) return 0;
    const { sections } = decode(invoice);
    const field = name => sections.find(item => item.name === name)?.value;
    const msats = Number(field('amount'));
    if (!Number.isSafeInteger(msats) || msats <= 0 || field('description_hash') !== createHash('sha256').update(raw).digest('hex')) return 0;
    if (request.tags.some(t => t[0] === 'amount') && tagOf(request, 'amount') !== String(msats)) return 0;
    return Math.floor(msats / 1000);
  } catch {
    return 0;
  }
}

/** The rank in a Brainstorm assertion, or 0. */
export function rankOf(event) {
  const rank = Number(tagOf(event, 'rank'));
  return Number.isFinite(rank) ? rank : 0;
}

/* ---------------------------------- ledger --------------------------------- */

export function openGames(filename, zapKey, now = () => Date.now()) {
  closeSync(openSync(filename, 'a', 0o600));
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS game_awards (
      game TEXT NOT NULL, pubkey TEXT NOT NULL, reason TEXT NOT NULL, points INTEGER NOT NULL,
      partner TEXT NOT NULL, day INTEGER NOT NULL, PRIMARY KEY(game,pubkey,reason)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS game_award_pairs ON game_awards(pubkey,partner,reason,day);
    CREATE TABLE IF NOT EXISTS game_dealt (
      game TEXT NOT NULL, part TEXT NOT NULL, event TEXT NOT NULL, PRIMARY KEY(game,part)
    ) WITHOUT ROWID;`);
  const key = gamesKey(zapKey);
  const pubkey = getPublicKey(key);
  const pairCount = db.prepare('SELECT COUNT(*) AS n FROM game_awards WHERE pubkey=? AND partner=? AND reason=? AND day=?');
  const insert = db.prepare('INSERT OR IGNORE INTO game_awards(game,pubkey,reason,points,partner,day) VALUES(?,?,?,?,?,?)');
  const sums = db.prepare(`SELECT COALESCE(SUM(points),0) AS points, COUNT(CASE WHEN reason='win' THEN 1 END) AS wins
    FROM game_awards WHERE pubkey=?`);
  const ofGame = db.prepare('SELECT pubkey,reason,points FROM game_awards WHERE game=?');

  /* Hokm: this server deals. The deck comes from a secret and the game id, so it is the same
     however often it is asked for, and nothing about it is stored before it is shown. */
  const hokmSecret = createHmac('sha256', Buffer.from(key)).update('nostr.buzz/games/hokm/v1').digest();
  const deckOf = game => {
    const deck = fullDeck();
    let pool = Buffer.alloc(0);
    let at = 0;
    let round = 0;
    const byte = () => {
      if (at >= pool.length) {
        pool = createHmac('sha256', hokmSecret).update(`deck:${game}:${round++}`).digest();
        at = 0;
      }
      return pool[at++];
    };
    // Fisher-Yates; bytes that would favour some cards are thrown away.
    for (let i = deck.length - 1; i > 0; i--) {
      const span = i + 1;
      const limit = 256 - (256 % span);
      let value;
      do value = byte(); while (value >= limit);
      const j = value % span;
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
  };
  const saltOf = game => createHmac('sha256', hokmSecret).update(`salt:${game}`).digest('hex');
  const dealtGet = db.prepare('SELECT event FROM game_dealt WHERE game=? AND part=?');
  const dealtPut = db.prepare('INSERT OR IGNORE INTO game_dealt(game,part,event) VALUES(?,?,?)');
  /** One event per game and part, made once and kept: asking again returns the same event. */
  const dealtOnce = (game, part, make) => {
    const stored = dealtGet.get(game, part);
    if (stored) return { event: JSON.parse(stored.event), fresh: false };
    dealtPut.run(game, part, JSON.stringify(make()));
    return { event: JSON.parse(dealtGet.get(game, part).event), fresh: true };
  };
  const sealTo = (player, cards) => nip44.v2.encrypt(cards.join(','), nip44.v2.utils.getConversationKey(key, player));
  const dealerEvent = (game, tags) => finalizeEvent({
    kind: GAME_KIND, created_at: Math.floor(now() / 1000), content: '',
    tags: [['e', game], ...tags, ['alt', 'Cards dealt for a game of Hokm on nostr.buzz']],
  }, key);

  const totals = player => {
    const row = sums.get(player);
    return { points: Number(row.points), wins: Number(row.wins) };
  };
  const give = (game, player, reason, points, partners) => {
    const day = Math.floor(now() / 86_400_000);
    const partner = partners.find(other => pairCount.get(player, other, reason, day).n < PAIR_DAILY_CAP);
    return partner !== undefined && points > 0 && insert.run(game, player, reason, points, partner, day).changes > 0;
  };

  return {
    pubkey,
    totals,
    /**
     * Award what a finished game earns. `ranks`: pubkey -> trust rank; `issuers`: winner -> the
     * nostrPubkey of their Lightning service. Returns the players whose totals changed.
     */
    settle(state, receipts, ranks, issuers, verify) {
      if (!state.finished) return [];
      const { id, players } = state.setup;
      if (!playedEnough(state)) return [];
      const trusted = player => (ranks.get(player) ?? 0) >= TRUST_MIN_RANK;
      const losers = players.filter(player => !state.winners.includes(player));
      const changed = new Set();
      for (const winner of state.winners) {
        if (give(id, winner, 'win', WIN_POINTS, losers.filter(trusted))) changed.add(winner);
      }
      for (const loser of losers) {
        let best = { sats: 0, winner: '' };
        for (const winner of state.winners.filter(trusted)) {
          for (const receipt of receipts) {
            const sats = gameZap(receipt, { gameId: id, winner, loser, issuer: issuers.get(winner), verify });
            if (sats > best.sats) best = { sats, winner };
          }
        }
        if (best.winner && give(id, loser, 'zap', zapPoints(best.sats), [best.winner])) changed.add(loser);
      }
      return [...changed];
    },
    /**
     * What the dealer owes a game of Hokm as it stands: the deal once everyone joined, the
     * ruler's other cards once trump is named, and the whole deck once the game is over.
     * Returns every such event, and which of them are new (to publish).
     */
    dealHokm(state) {
      const { id, players, hakem } = state.setup;
      if (state.setup.game !== 'hokm' || !state.started) return { events: [], fresh: [] };
      const deck = deckOf(id);
      const salt = saltOf(id);
      const parts = [dealtOnce(id, 'deal', () => dealerEvent(id, [
        ['action', 'deal'],
        ['deck', sha256Hex(`${deck.join(',')}:${salt}`)],
        ...players.map((player, index) => ['hand', player, sealTo(player, index === hakem ? handOf(deck, index).slice(0, FIRST_CARDS) : handOf(deck, index))]),
      ]))];
      if (state.trump) {
        parts.push(dealtOnce(id, 'deal2', () => dealerEvent(id, [
          ['action', 'deal2'], ['hand', players[hakem], sealTo(players[hakem], handOf(deck, hakem).slice(FIRST_CARDS))],
        ])));
      }
      if (state.finished) {
        parts.push(dealtOnce(id, 'reveal', () => dealerEvent(id, [
          ['action', 'reveal'], ['cards', deck.join(',')], ['salt', salt], ['last', state.last.id],
        ])));
      }
      return { events: parts.map(part => part.event), fresh: parts.filter(part => part.fresh).map(part => part.event) };
    },
    awards: game => ofGame.all(game).map(row => ({ pubkey: row.pubkey, reason: row.reason, points: Number(row.points) })),
    /** A player's totals as a NIP-85 assertion. */
    assertion(player) {
      const { points, wins } = totals(player);
      return finalizeEvent({
        kind: 30382,
        created_at: Math.floor(now() / 1000),
        content: '',
        tags: [['d', player], ['p', player], ['game_points', String(points)], ['game_wins', String(wins)]],
      }, key);
    },
    profile() {
      return finalizeEvent({
        kind: 0,
        created_at: PROFILE_AT,
        content: JSON.stringify({
          name: 'nostr.buzz games',
          about: 'Points from Combs games on nostr.buzz, as NIP-85 assertions (game_points, game_wins).', // Kept as first published: the event's time is fixed.
          picture: 'https://nostr.buzz/bee.png',
          website: 'https://nostr.buzz',
          bot: true,
        }),
        tags: [],
      }, key);
    },
  };
}
