/**
 * Hokm: the Persian trick game for four, in two teams (players 1 and 3 against 2 and 4).
 * One copy of the rules, used by the app (through src/lib/games/hokm.ts) and by this server.
 *
 * Cards have to stay hidden, so the nostr.buzz server deals. Its deal event carries each
 * player's hand encrypted to that player, and a hash of the whole shuffled deck (the "commit").
 * The ruler (hakem) first gets only five cards, names the trump suit, and then gets the rest.
 * When the game is over the server shows the deck; everyone can check it matches the commit,
 * and that every card played was really held and followed suit. A player who broke that
 * loses the game for their team.
 *
 * This file has no imports: the caller passes `sha256` (text in, lowercase hex out), `verify`
 * (checks an event's signature) and `dealer` (the server's public key).
 */

export const GAME_KIND = 8193;
export const HOKM = 'hokm-v1';
export const TIMEOUT_SECONDS = 24 * 60 * 60;
export const MAX_GAME_EVENTS = 400;
export const SUITS = 'SHDC';
export const RANKS = '23456789TJQKA';
/** Tricks a team needs to win. */
export const TRICKS_TO_WIN = 7;

const HEX64 = /^[0-9a-f]{64}$/;
const CARD = /^[2-9TJQKA][SHDC]$/;
const tagOf = (event, name) => event.tags.find(([key]) => key === name)?.[1];

/** All 52 cards, in a fixed order. */
export const fullDeck = () => [...SUITS].flatMap(suit => [...RANKS].map(rank => rank + suit));
export const teamOf = index => index % 2;
/** The 13 cards of a player in a shuffled deck, and the five the ruler sees before naming trump. */
export const handOf = (deck, index) => deck.slice(index * 13, index * 13 + 13);
export const FIRST_CARDS = 5;

export function parseHokmStart(event) {
  if (event?.kind !== GAME_KIND || tagOf(event, 'game') !== HOKM || tagOf(event, 'e')) return;
  const players = event.tags.filter(([name]) => name === 'p').map(([, value]) => value);
  if (players.length !== 4 || new Set(players).size !== 4 || !players.every(pubkey => HEX64.test(pubkey))) return;
  if (players[0] !== event.pubkey || !HEX64.test(event.id)) return;
  // The ruler comes from the game id, so nobody picks.
  return { game: 'hokm', id: event.id, host: event.pubkey, players, hakem: parseInt(event.id[63], 16) % 4, createdAt: event.created_at };
}

/** The winner (place 0 to 3 in the trick) of four cards, given the trump suit. */
export function trickWinner(cards, trump) {
  let best = 0;
  for (let i = 1; i < cards.length; i++) {
    const [card, top] = [cards[i], cards[best]];
    const beats = card[1] === top[1] ? RANKS.indexOf(card[0]) > RANKS.indexOf(top[0]) : card[1] === trump;
    if (beats) best = i;
  }
  return best;
}

/** The cards of `hand` that may be played now: the suit led must be followed when held. */
export function playable(hand, trick) {
  if (trick.length === 0) return hand;
  const suit = trick[0].card[1];
  const same = hand.filter(card => card[1] === suit);
  return same.length ? same : hand;
}

function parseStep(event, gameId) {
  if (event.kind !== GAME_KIND || tagOf(event, 'e') !== gameId) return;
  const type = tagOf(event, 'action');
  if (type === 'join') return { join: true };
  const prev = tagOf(event, 'prev') ?? '';
  const n = Number(tagOf(event, 'n'));
  if (!HEX64.test(prev) || !Number.isSafeInteger(n) || n < 1) return;
  if (type === 'trump') {
    const suit = tagOf(event, 'suit') ?? '';
    return suit.length === 1 && SUITS.includes(suit) ? { event, n, prev, action: { type, suit } } : undefined;
  }
  if (type === 'play') {
    const card = tagOf(event, 'card') ?? '';
    return CARD.test(card) ? { event, n, prev, action: { type, card } } : undefined;
  }
  if (type === 'resign') return { event, n, prev, action: { type } };
  if (type === 'timeout') {
    const player = tagOf(event, 'p') ?? '';
    return HEX64.test(player) ? { event, n, prev, action: { type, player } } : undefined;
  }
}

/** The team of `index` loses: someone left, was skipped, or cheated. */
function lose(state, index, end) {
  return {
    ...state, finished: true, end,
    active: state.active.map((value, i) => (i === index ? false : value)),
    winners: state.setup.players.filter((_, i) => teamOf(i) !== teamOf(index)),
  };
}

function apply(state, step) {
  if (!state.started || state.finished || step.n !== state.last.n + 1 || step.prev !== state.last.id) return;
  const { players } = state.setup;
  const by = players.indexOf(step.event.pubkey);
  if (by === -1) return;
  const next = { ...state, last: { id: step.event.id, n: step.n, at: step.event.created_at } };
  const { action } = step;
  if (action.type === 'resign') return lose(next, by, 'left');
  if (action.type === 'timeout') {
    if (by === state.turn || action.player !== players[state.turn] || step.event.created_at < state.last.at + TIMEOUT_SECONDS) return;
    return lose(next, state.turn, 'left');
  }
  if (by !== state.turn || !state.commit) return;
  if (action.type === 'trump') return state.trump ? undefined : { ...next, trump: action.suit };
  if (!state.trump || state.played.includes(action.card)) return;
  const trick = [...state.trick, { by, card: action.card }];
  const played = [...state.played, action.card];
  const plays = [...state.plays, { by, card: action.card, lead: state.trick[0]?.card[1] }];
  if (trick.length < 4) return { ...next, trick, played, plays, turn: (by + 1) % 4, plies: state.plies + 1 };
  const winner = trick[trickWinner(trick.map(item => item.card), state.trump)].by;
  const tricks = state.tricks.map((count, team) => (team === teamOf(winner) ? count + 1 : count));
  const done = { ...next, trick: [], lastTrick: { cards: trick, winner }, played, plays, tricks, turn: winner, plies: state.plies + 1 };
  if (tricks[teamOf(winner)] < TRICKS_TO_WIN) return done;
  return { ...done, finished: true, end: 'won', winners: players.filter((_, index) => teamOf(index) === teamOf(winner)) };
}

/** The first player who played a card they did not hold, or did not follow suit when they could. */
function firstCheat(plays, deck) {
  const hands = [0, 1, 2, 3].map(index => handOf(deck, index));
  for (const { by, card, lead } of plays) {
    const hand = hands[by];
    if (!hand.includes(card)) return by;
    if (lead && card[1] !== lead && hand.some(held => held[1] === lead)) return by;
    hands[by] = hand.filter(held => held !== card);
  }
  return -1;
}

/**
 * Replay a game from its events (start excluded): the players' steps, and the dealer's deal
 * and reveal. Anything unsigned, from someone else, or against the rules is ignored.
 */
export function replayHokm(setup, events, { verify, sha256, dealer }) {
  const joined = new Set([setup.host]);
  const children = new Map();
  const seen = new Set();
  let commit;
  let reveal;
  for (const event of events.slice(0, MAX_GAME_EVENTS)) {
    if (seen.has(event.id) || event.kind !== GAME_KIND || tagOf(event, 'e') !== setup.id) continue;
    seen.add(event.id);
    if (event.pubkey === dealer) {
      if (!verify(event)) continue;
      const action = tagOf(event, 'action');
      const deck = tagOf(event, 'deck') ?? '';
      if (action === 'deal' && HEX64.test(deck)) commit ??= deck;
      if (action === 'reveal' && (!reveal || event.created_at < reveal.at || (event.created_at === reveal.at && event.id < reveal.id))) {
        reveal = { id: event.id, at: event.created_at, cards: (tagOf(event, 'cards') ?? '').split(','), salt: tagOf(event, 'salt') ?? '', last: tagOf(event, 'last') ?? '' };
      }
      continue;
    }
    if (!setup.players.includes(event.pubkey)) continue;
    const parsed = parseStep(event, setup.id);
    if (!parsed || !verify(event)) continue;
    if (parsed.join) joined.add(event.pubkey);
    else children.set(parsed.prev, [...(children.get(parsed.prev) ?? []), parsed]);
  }
  const start = {
    setup,
    joined: setup.players.filter(pubkey => joined.has(pubkey)),
    started: setup.players.every(pubkey => joined.has(pubkey)),
    commit,
    trump: undefined,
    active: [true, true, true, true],
    turn: setup.hakem,
    last: { id: setup.id, n: 0, at: setup.createdAt },
    finished: false,
    winners: [],
    tricks: [0, 0],
    trick: [],
    played: [],
    plays: [],
    plies: 0,
    checked: false,
  };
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
  // Once the dealer has shown the deck the game is closed at the step the reveal names: a
  // longer line of steps made afterwards, with every card known, does not count.
  const closed = () => {
    if (!reveal || !commit) return;
    const steps = new Map([...children.values()].flat().map(step => [step.event.id, step]));
    const line = [];
    for (let id = reveal.last; id !== setup.id; id = line[0].prev) {
      const step = steps.get(id);
      if (!step || line.length > MAX_GAME_EVENTS) return;
      line.unshift(step);
    }
    let state = start;
    for (const step of line) {
      state = apply(state, step);
      if (!state) return;
    }
    return state.finished ? state : undefined;
  };
  const state = closed() ?? best(start);
  // After the game, the shown deck settles whether everyone played fairly.
  if (!state.finished || !reveal || !commit) return state;
  const sorted = [...reveal.cards].sort().join(',');
  if (sorted !== fullDeck().sort().join(',') || sha256(`${reveal.cards.join(',')}:${reveal.salt}`) !== commit) return state;
  const cheat = firstCheat(state.plays, reveal.cards);
  if (cheat === -1) return { ...state, checked: true, deck: reveal.cards };
  return { ...lose(state, cheat, 'cheat'), active: state.active, cheat, checked: true, deck: reveal.cards };
}

const now = () => Math.floor(Date.now() / 1000);

export function hokmStartTemplate(host, others) {
  return {
    kind: GAME_KIND, content: '', created_at: now(),
    tags: [['game', HOKM], ['p', host], ...others.map(pubkey => ['p', pubkey]), ['alt', 'A game of Hokm on nostr.buzz']],
  };
}

/** A join, or the next step after the state's last one. */
export function hokmStepTemplate(state, action) {
  const tags = [['e', state.setup.id], ['action', action.type]];
  if (action.type !== 'join') {
    tags.push(['prev', state.last.id], ['n', String(state.last.n + 1)]);
    if (action.type === 'trump') tags.push(['suit', action.suit]);
    if (action.type === 'play') tags.push(['card', action.card]);
    if (action.type === 'timeout') tags.push(['p', action.player]);
  }
  tags.push(['alt', 'A move in a game of Hokm on nostr.buzz']);
  return { kind: GAME_KIND, content: '', created_at: now(), tags };
}
