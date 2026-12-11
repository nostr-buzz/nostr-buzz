import { t } from '@/lib/i18n';
import { RoomEvent, type Participant, type RemoteParticipant, type Room } from 'livekit-client';
import { hasHostRole } from '@/lib/meetings/api';
import { collaborationAuthor, type CollaborationAuthor } from './collaborationAuthor';

// Polls and questions in a meeting. One host keeps them: the one in the room longest. Everyone sends
// what they do to that keeper, which checks it (one vote each, only hosts start or close polls) and
// tells the room the result. Only a host's word about the board is taken, so nobody can add votes
// or questions in someone else's name. When the keeper leaves, the next host goes on from their copy.

const TOPIC = 'concord.meeting.ask.v1';
export const POLL_LENGTH = 200;
export const OPTION_LENGTH = 80;
export const MAX_OPTIONS = 6;
export const QUESTION_LENGTH = 300;
const MAX_POLLS = 20;
const MAX_QUESTIONS = 100;
const MAX_OPEN_PER_PERSON = 10;
const MAX_PACKET = 12 * 1024;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RETRY_DELAYS = [400, 800, 1500, 2500, 4000, 6000, 8000];
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export interface Poll {
  id: string;
  by: CollaborationAuthor;
  question: string;
  options: string[];
  counts: number[];
  closed: boolean;
  at: number;
  /** Raised by the keeper on every change, so an older copy never replaces a newer one. */
  rev: number;
}

export interface Question {
  id: string;
  by: CollaborationAuthor;
  text: string;
  votes: number;
  answered: boolean;
  at: number;
  rev: number;
}

export interface AskBoard {
  polls: Poll[];
  questions: Question[];
}

export type AskRequest =
  | { k: 'poll'; id: string; question: string; options: string[] }
  | { k: 'vote'; poll: string; choice: number }
  | { k: 'close'; poll: string }
  | { k: 'ask'; id: string; text: string }
  | { k: 'up'; question: string }
  | { k: 'answer'; question: string }
  | { k: 'remove'; question: string };

interface Change {
  polls?: Poll[];
  questions?: Question[];
  gone?: string;
}

/** What the keeper remembers across reconnects: who voted and who raised which question. */
export function askMemory() {
  return { voters: new Map<string, Set<string>>(), raised: new Map<string, Set<string>>(), removed: new Set<string>() };
}
export type AskMemory = ReturnType<typeof askMemory>;

/** One line of text: controls and direction overrides out, spaces folded. */
export function askText(value: string, max: number) {
  return value.replace(/[\p{Cc}‪-‮⁦-⁩]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1e6;
const text = (value: unknown, max: number) => typeof value === 'string' && value.length <= max * 2 ? askText(value, max) : '';

function parseAuthor(value: unknown) {
  if (!value || typeof value !== 'object' || !('identity' in value) || typeof value.identity !== 'string' ||
      !value.identity || value.identity.length > 256 || !('name' in value) || typeof value.name !== 'string') return;
  return collaborationAuthor({ identity: value.identity, name: value.name });
}

function parseOptions(value: unknown) {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_OPTIONS) return;
  const options = value.map(option => text(option, OPTION_LENGTH));
  return options.every(Boolean) ? options : undefined;
}

function parsePoll(value: unknown): Poll | undefined {
  if (!value || typeof value !== 'object') return;
  const v = value as Record<string, unknown>;
  const by = parseAuthor(v.by);
  const question = text(v.question, POLL_LENGTH);
  const options = parseOptions(v.options);
  if (!isId(v.id) || !by || !question || !options || !Array.isArray(v.counts) || v.counts.length !== options.length ||
      !v.counts.every(isCount) || typeof v.closed !== 'boolean' || !isCount(v.rev) || typeof v.at !== 'number' || !Number.isFinite(v.at)) return;
  return { id: v.id, by, question, options, counts: v.counts, closed: v.closed, at: v.at, rev: v.rev };
}

function parseQuestion(value: unknown): Question | undefined {
  if (!value || typeof value !== 'object') return;
  const v = value as Record<string, unknown>;
  const by = parseAuthor(v.by);
  const said = text(v.text, QUESTION_LENGTH);
  if (!isId(v.id) || !by || !said || !isCount(v.votes) || typeof v.answered !== 'boolean' || !isCount(v.rev) ||
      typeof v.at !== 'number' || !Number.isFinite(v.at)) return;
  return { id: v.id, by, text: said, votes: v.votes, answered: v.answered, at: v.at, rev: v.rev };
}

function parseRequest(v: Record<string, unknown>): AskRequest | undefined {
  switch (v.k) {
    case 'poll': {
      const question = text(v.question, POLL_LENGTH);
      const options = parseOptions(v.options);
      return isId(v.id) && question && options ? { k: 'poll', id: v.id, question, options } : undefined;
    }
    case 'vote':
      return isId(v.poll) && isCount(v.choice) && v.choice < MAX_OPTIONS ? { k: 'vote', poll: v.poll, choice: v.choice } : undefined;
    case 'close':
      return isId(v.poll) ? { k: 'close', poll: v.poll } : undefined;
    case 'ask': {
      const said = text(v.text, QUESTION_LENGTH);
      return isId(v.id) && said ? { k: 'ask', id: v.id, text: said } : undefined;
    }
    case 'up': case 'answer': case 'remove':
      return isId(v.question) ? { k: v.k, question: v.question } : undefined;
  }
}

function parseChange(v: Record<string, unknown>): Change | undefined {
  if (v.k === 'gone') return isId(v.id) ? { gone: v.id } : undefined;
  if (!Array.isArray(v.polls) || !Array.isArray(v.questions) || v.polls.length > MAX_POLLS || v.questions.length > MAX_QUESTIONS) return;
  const polls = v.polls.map(parsePoll);
  const questions = v.questions.map(parseQuestion);
  if (!polls.every(Boolean) || !questions.every(Boolean)) return;
  return { polls: polls as Poll[], questions: questions as Question[] };
}

/** The host who keeps the board: in the room longest, the same for everyone. */
export function keeperOf(room: Room) {
  const hosts = [room.localParticipant, ...room.remoteParticipants.values()].filter(person => hasHostRole(person.metadata));
  hosts.sort((a, b) => (a.joinedAt?.getTime() ?? Infinity) - (b.joinedAt?.getTime() ?? Infinity) ||
    (a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0));
  return hosts[0]?.identity;
}

/** A copy of the board on its way from the keeper. */
interface Pulling extends AskBoard {
  from: string;
  token: string;
  timer?: ReturnType<typeof setTimeout>;
}

export function openAsk(room: Room, signal: AbortSignal, memory: AskMemory, read: () => AskBoard, write: (board: AskBoard) => void,
  onKeeper: (keeper: string | undefined) => void, report: (message: string) => void) {
  const { voters, raised, removed } = memory;
  const answered = new Map<string, number>();
  let keeper: string | undefined;
  let pulling: Pulling | undefined;
  const me = () => room.localParticipant.identity;

  function publish(message: object, to?: string[]) {
    signal.throwIfAborted();
    const data = encoder.encode(JSON.stringify(message));
    if (data.length > MAX_PACKET) throw new Error('Ask packet exceeds limit');
    return room.localParticipant.publishData(data, { topic: TOPIC, reliable: true, destinationIdentities: to });
  }

  function upsert<T extends { id: string; rev: number }>(list: T[], item: T, cap: number) {
    if (removed.has(item.id)) return list;
    const at = list.findIndex(old => old.id === item.id);
    if (at < 0) return [...list, item].slice(-cap);
    if (list[at].rev >= item.rev) return list;
    const next = list.slice();
    next[at] = item;
    return next;
  }
  function apply(board: AskBoard, change: Change): AskBoard {
    let { polls, questions } = board;
    if (change.gone) {
      const gone = change.gone;
      removed.add(gone);
      polls = polls.filter(poll => poll.id !== gone);
      questions = questions.filter(question => question.id !== gone);
    }
    for (const poll of change.polls ?? []) polls = upsert(polls, poll, MAX_POLLS);
    for (const question of change.questions ?? []) questions = upsert(questions, question, MAX_QUESTIONS);
    return polls === board.polls && questions === board.questions ? board : { polls, questions };
  }
  function take(change: Change) {
    const board = read();
    const next = apply(board, change);
    if (next !== board) write(next);
    // A copy on its way in gets what changed meanwhile too.
    if (pulling) Object.assign(pulling, apply(pulling, change));
  }

  /** The keeper's judgement of what someone asked for: the change it makes, if any. */
  function decide(request: AskRequest, from: Participant): Change | undefined {
    const host = hasHostRole(from.metadata);
    const { polls, questions } = read();
    const by = collaborationAuthor(from);
    switch (request.k) {
      case 'poll': {
        if (!host || polls.length >= MAX_POLLS || removed.has(request.id) || polls.some(poll => poll.id === request.id)) return;
        const { id, question, options } = request;
        return { polls: [{ id, by, question, options, counts: options.map(() => 0), closed: false, at: Date.now(), rev: 1 }] };
      }
      case 'vote': {
        const poll = polls.find(item => item.id === request.poll);
        if (!poll || poll.closed || request.choice >= poll.options.length) return;
        const seen = voters.get(poll.id) ?? new Set<string>();
        if (seen.has(from.identity)) return;
        seen.add(from.identity);
        voters.set(poll.id, seen);
        const counts = poll.counts.map((count, index) => index === request.choice ? count + 1 : count);
        return { polls: [{ ...poll, counts, rev: poll.rev + 1 }] };
      }
      case 'close': {
        const poll = polls.find(item => item.id === request.poll);
        return host && poll && !poll.closed ? { polls: [{ ...poll, closed: true, rev: poll.rev + 1 }] } : undefined;
      }
      case 'ask': {
        const open = questions.filter(question => question.by.identity === from.identity && !question.answered).length;
        if (questions.length >= MAX_QUESTIONS || open >= MAX_OPEN_PER_PERSON || removed.has(request.id) ||
            questions.some(question => question.id === request.id)) return;
        return { questions: [{ id: request.id, by, text: request.text, votes: 0, answered: false, at: Date.now(), rev: 1 }] };
      }
      case 'up': {
        const question = questions.find(item => item.id === request.question);
        if (!question || question.answered || question.by.identity === from.identity) return;
        const seen = raised.get(question.id) ?? new Set<string>();
        if (seen.has(from.identity)) return;
        seen.add(from.identity);
        raised.set(question.id, seen);
        return { questions: [{ ...question, votes: question.votes + 1, rev: question.rev + 1 }] };
      }
      case 'answer': {
        const question = questions.find(item => item.id === request.question);
        return host && question && !question.answered ? { questions: [{ ...question, answered: true, rev: question.rev + 1 }] } : undefined;
      }
      case 'remove': {
        const question = questions.find(item => item.id === request.question);
        return question && (host || question.by.identity === from.identity) ? { gone: question.id } : undefined;
      }
    }
  }

  async function settle(request: AskRequest, from: Participant) {
    const change = decide(request, from);
    if (!change) return false;
    take(change);
    await publish(change.gone ? { k: 'gone', id: change.gone } : { k: 'items', polls: change.polls ?? [], questions: change.questions ?? [] });
    return true;
  }

  /** The whole board for someone who just came, in pieces that fit a packet. */
  async function answer(to: string, token: string) {
    const last = answered.get(to) ?? -Infinity;
    if (performance.now() - last < 350) return;
    answered.set(to, performance.now());
    const { polls, questions } = read();
    let piece: AskBoard = { polls: [], questions: [] };
    let size = 0;
    const send = (done: boolean) => publish({ k: 'items', snap: token, done, ...piece }, [to]);
    const items = [...polls.map(poll => ({ poll })), ...questions.map(question => ({ question }))];
    for (const item of items) {
      const bytes = encoder.encode(JSON.stringify(item)).length;
      if (size && size + bytes > MAX_PACKET - 512) {
        await send(false);
        piece = { polls: [], questions: [] };
        size = 0;
      }
      if ('poll' in item) piece.polls.push(item.poll);
      else piece.questions.push(item.question);
      size += bytes;
    }
    await send(true);
  }

  function pull() {
    clearTimeout(pulling?.timer);
    pulling = undefined;
    if (!keeper || keeper === me() || signal.aborted) return;
    const asking: Pulling = { from: keeper, token: crypto.randomUUID(), polls: [], questions: [] };
    pulling = asking;
    let attempt = 0;
    const send = () => {
      if (signal.aborted || pulling !== asking) return;
      if (attempt === RETRY_DELAYS.length) {
        pulling = undefined;
        report(t('Polls and questions could not load. They will catch up as they change.'));
        return;
      }
      asking.timer = setTimeout(send, RETRY_DELAYS[attempt++]);
      // The next try covers a send that failed and one that was lost.
      void publish({ k: 'hello', token: asking.token }, [asking.from]).catch(() => {});
    };
    asking.timer = setTimeout(send, 0);
  }

  function elect() {
    const next = keeperOf(room);
    if (next === keeper) return;
    keeper = next;
    onKeeper(keeper);
    pull();
  }

  function receive(payload: Uint8Array, sender?: RemoteParticipant, _kind?: unknown, topic?: string) {
    if (topic !== TOPIC || !sender?.identity || payload.length > MAX_PACKET) return;
    let message: unknown;
    try { message = JSON.parse(decoder.decode(payload)); } catch { return; }
    if (!message || typeof message !== 'object' || Array.isArray(message)) return;
    const v = message as Record<string, unknown>;
    if (v.k === 'items' || v.k === 'gone') {
      if (!hasHostRole(sender.metadata)) return;
      const change = parseChange(v);
      if (!change) return;
      if (pulling && v.snap === pulling.token && sender.identity === pulling.from) {
        Object.assign(pulling, apply(pulling, change));
        if (v.done === true) {
          clearTimeout(pulling.timer);
          // The keeper's copy is the board: what this device had from an earlier keeper goes.
          write({ polls: pulling.polls, questions: pulling.questions });
          pulling = undefined;
        }
        return;
      }
      take(change);
      return;
    }
    if (keeper !== me()) return;
    if (v.k === 'hello') {
      if (isId(v.token)) void answer(sender.identity, v.token).catch(() => {});
      return;
    }
    const request = parseRequest(v);
    if (request) void settle(request, sender).catch(() => report(t('Couldn’t reach everyone. Try again.')));
  }

  room.on(RoomEvent.DataReceived, receive);
  room.on(RoomEvent.ParticipantConnected, elect);
  room.on(RoomEvent.ParticipantDisconnected, elect);
  room.on(RoomEvent.ParticipantMetadataChanged, elect);
  elect();
  signal.addEventListener('abort', () => {
    clearTimeout(pulling?.timer);
    pulling = undefined;
    room.off(RoomEvent.DataReceived, receive);
    room.off(RoomEvent.ParticipantConnected, elect);
    room.off(RoomEvent.ParticipantDisconnected, elect);
    room.off(RoomEvent.ParticipantMetadataChanged, elect);
  }, { once: true });

  return {
    /** Does what this person asked: at once when they keep the board, otherwise through the keeper. */
    async send(request: AskRequest) {
      if (signal.aborted) return false;
      if (!keeper) {
        report(t('Polls and questions need a host in the meeting.'));
        return false;
      }
      try {
        if (keeper === me()) return await settle(request, room.localParticipant);
        await publish(request, [keeper]);
        return true;
      } catch {
        if (!signal.aborted) report(t('Couldn’t reach everyone. Try again.'));
        return false;
      }
    },
  };
}
