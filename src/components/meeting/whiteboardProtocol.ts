import { t } from '@/lib/i18n';
import { RoomEvent, type RemoteParticipant, type Room } from 'livekit-client';

export const BOARD_WIDTH = 1000;
export const BOARD_HEIGHT = 600;
export const MAX_POINTS = 128;
export const MAX_STROKES = 400;
export const INKS = { Ink: '#172554', Blue: '#1d4ed8', Berry: '#be185d', Green: '#047857' };
export type Ink = keyof typeof INKS;
export interface Stroke {
  id: string;
  ink: Ink;
  points: number[]; // Alternating x/y in the shared SVG viewBox.
}
/** Where a clear came from: this person, someone in the room (named), or a sync that brought one this device missed. */
export type ClearSource = 'me' | 'sync' | RemoteParticipant;

// v2: requests carry short IDs (400 of them fit one packet) and the board's clear.
const TOPIC = 'concord.meeting.board.v2';
const BATCH = 8;
const MAX_PACKET = 12 * 1024;
const STROKE_ID = /^[0-9a-f]{12}-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** A stroke's time and the first 8 hex of its random part: unique enough on one board, in a fifth of the bytes. */
const SHORT_ID = /^[0-9a-f]{20}$/;
/** A clear: every stroke from this time (ms, 12 hex) or before is gone. */
const CUTOFF = /^[0-9a-f]{12}$/;
const MAX_PEERS = 32;
const RETRY_DELAYS = [400, 800, 1500, 2500, 4000, 6000, 8000];
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

const shortId = (id: string) => id.slice(0, 12) + id.slice(13, 21);
const hexTime = (time: number) => time.toString(16).padStart(12, '0');
/** Whether a clear at `cutoff` took this stroke (by full or short ID) away. */
const cleared = (id: string, cutoff: string) => !!cutoff && id.slice(0, 12) <= cutoff;

/** A stroke drawn now; after a clear, a clock running behind still puts it after the clear. */
export function newStroke(ink: Ink, points: number[], cutoff = ''): Stroke {
  const time = Math.max(Date.now(), cutoff ? parseInt(cutoff, 16) + 1 : 0);
  return { id: hexTime(time) + '-' + crypto.randomUUID(), ink, points };
}

function parseStroke(value: unknown): Stroke | undefined {
  if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string' ||
      !STROKE_ID.test(value.id) ||
      !('ink' in value) || typeof value.ink !== 'string' || !Object.hasOwn(INKS, value.ink) ||
      !('points' in value) || !Array.isArray(value.points)) return;
  const points: unknown[] = value.points;
  if (!points.length || points.length > MAX_POINTS * 2 || points.length % 2 ||
      !points.every((n, i): n is number => typeof n === 'number' && Number.isInteger(n) &&
        n >= 0 && n <= (i % 2 ? BOARD_HEIGHT : BOARD_WIDTH))) return;
  return { id: value.id, ink: value.ink as Ink, points };
}

// A bounded set union: top K by stable ID, with a canonical tie-break even for
// conflicting copies. Replaying overlapping snapshots cannot undo newer work, and
// nothing from before the board's last clear comes back.
export function mergeStrokes(current: Stroke[], incoming: Stroke[], cutoff = ''): Stroke[] {
  const byId = new Map(current.filter(stroke => !cleared(stroke.id, cutoff)).map(stroke => [stroke.id, stroke]));
  for (const stroke of incoming) {
    if (cleared(stroke.id, cutoff)) continue;
    const old = byId.get(stroke.id);
    if (!old || JSON.stringify(stroke) > JSON.stringify(old)) byId.set(stroke.id, stroke);
  }
  const next = [...byId.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).slice(-MAX_STROKES);
  return next.length === current.length && next.every((s, i) => s === current[i]) ? current : next;
}

interface PeerSync {
  request?: string;
  timer?: ReturnType<typeof setTimeout>;
  answering: boolean;
  lastAnswer: number;
}

function validIds(ids: unknown): ids is string[] {
  return Array.isArray(ids) && ids.length <= MAX_STROKES && ids.every(id => typeof id === 'string' && SHORT_ID.test(id));
}

function cutoffOf(message: object) {
  return 'clear' in message && typeof message.clear === 'string' && CUTOFF.test(message.clear) ? message.clear : '';
}

function covers(strokes: Stroke[], cutoff: string, ids: string[]) {
  const retained = new Set(strokes.map(s => shortId(s.id)));
  const floor = strokes.length === MAX_STROKES ? shortId(strokes[0].id) : '';
  // An ID below our retention floor has already been superseded in the bounded union,
  // and one from before the last clear is gone on purpose.
  return ids.every(id => retained.has(id) || (floor && id < floor) || cleared(id, cutoff));
}

/** This device's copy of the board. */
export interface BoardStore {
  strokes(): Stroke[];
  /** The last clear, or '' if there has been none. */
  cutoff(): string;
  /** New strokes; with a cutoff when the board has been cleared since. */
  merge(strokes: Stroke[], clear?: { cutoff: string; source: ClearSource }): void;
}

export function openWhiteboard(room: Room, signal: AbortSignal, board: BoardStore, report: (message: string) => void) {
  const peers = new Map<string, PeerSync>();
  // One stroke after another, never dropped: what was drawn stays here even if sending fails.
  let sending = Promise.resolve();

  function publish(message: object, recipient?: string) {
    signal.throwIfAborted();
    const data = encoder.encode(JSON.stringify(message));
    if (data.length > MAX_PACKET) throw new Error('Board packet exceeds limit');
    return room.localParticipant.publishData(data, {
      topic: TOPIC, reliable: true, destinationIdentities: recipient ? [recipient] : undefined,
    });
  }
  function failed() {
    if (!signal.aborted) report(t('Whiteboard sharing was interrupted. Use Sync board to try again.'));
  }
  function send(message: object) {
    sending = sending.then(() => publish(message)).catch(failed);
    return sending;
  }
  /** Learns of a clear this device has not applied yet. */
  function learn(cutoff: string, source: ClearSource) {
    if (cutoff && cutoff > board.cutoff()) board.merge([], { cutoff, source });
  }
  const withClear = (message: object) => board.cutoff() ? { ...message, clear: board.cutoff() } : message;

  function peerState(identity: string) {
    let peer = peers.get(identity);
    if (!peer && identity && peers.size < MAX_PEERS) {
      peer = { answering: false, lastAnswer: -Infinity };
      peers.set(identity, peer);
    }
    return peer;
  }

  // publishData resolving only confirms a local send. Discovery, subscription,
  // and the remote panel's listeners can all become ready at different times.
  function pull(identity: string) {
    const peer = peerState(identity);
    if (!peer || peer.request || signal.aborted) return;
    const request = crypto.randomUUID();
    peer.request = request;
    let attempt = 0;
    const ask = () => {
      if (signal.aborted || peer.request !== request) return;
      if (attempt === RETRY_DELAYS.length) {
        peer.request = undefined;
        report(t('A participant has not confirmed the whiteboard. Use Sync board to retry.'));
        return;
      }
      const ids = board.strokes().map(s => shortId(s.id));
      peer.timer = setTimeout(ask, RETRY_DELAYS[attempt++]);
      // The next attempt covers both explicit send failures and silent drops.
      void publish(withClear({ request: true, token: request, ids }), identity).catch(() => {});
    };
    peer.timer = setTimeout(ask, 0);
  }

  async function answer(identity: string, peer: PeerSync, token: string) {
    if (peer.answering || performance.now() - peer.lastAnswer < 350) return;
    peer.answering = true;
    peer.lastAnswer = performance.now();
    const snapshot = board.strokes();
    try {
      for (let i = 0; i < snapshot.length; i += BATCH) {
        if (peers.get(identity) !== peer) return;
        await publish({ strokes: snapshot.slice(i, i + BATCH) }, identity);
      }
      if (peers.get(identity) === peer) {
        await publish(withClear({ ack: token, ids: snapshot.map(s => shortId(s.id)) }), identity);
      }
    } catch {
      // The requester retries until it has the entire acknowledged snapshot.
    } finally { peer.answering = false; }
  }

  function receive(payload: Uint8Array, sender?: RemoteParticipant, _kind?: unknown, topic?: string) {
    if (topic !== TOPIC || !sender?.identity || payload.length > MAX_PACKET) return;
    let msg: unknown;
    try { msg = JSON.parse(decoder.decode(payload)); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    const identity = sender.identity;
    if ('strokes' in msg && Array.isArray(msg.strokes) && msg.strokes.length > 0 && msg.strokes.length <= BATCH) {
      const batch = msg.strokes.map(parseStroke);
      if (batch.every((s): s is Stroke => s !== undefined)) board.merge(batch);
      return;
    }
    // Someone cleared the board, everyone's copy.
    if ('clear' in msg && !('ids' in msg)) {
      learn(cutoffOf(msg), sender);
      return;
    }
    if (!('ids' in msg) || !validIds(msg.ids)) return;
    const peer = peerState(identity);
    if (!peer) return;
    // A peer that knows of a later clear than this device: it was missed here.
    learn(cutoffOf(msg), 'sync');
    if ('request' in msg && msg.request === true && 'token' in msg && typeof msg.token === 'string' &&
        /^[0-9a-f-]{36}$/.test(msg.token)) {
      void answer(identity, peer, msg.token);
      // A returning peer can have strokes that nobody else retained during its absence.
      if (!covers(board.strokes(), board.cutoff(), msg.ids)) pull(identity);
    } else if ('ack' in msg && peer.request && msg.ack === peer.request && covers(board.strokes(), board.cutoff(), msg.ids)) {
      clearTimeout(peer.timer);
      peer.request = undefined;
    }
  }

  function discover(participant: { identity: string }) { pull(participant.identity); }
  function forget(participant: { identity: string }) {
    const peer = peers.get(participant.identity);
    if (peer) {
      clearTimeout(peer.timer);
      peer.request = undefined;
      peers.delete(participant.identity);
    }
  }
  function sync() {
    for (const participant of room.remoteParticipants.values()) discover(participant);
  }

  room.on(RoomEvent.DataReceived, receive);
  room.on(RoomEvent.ParticipantConnected, discover);
  room.on(RoomEvent.ParticipantActive, discover);
  room.on(RoomEvent.ParticipantDisconnected, forget);
  sync();
  signal.addEventListener('abort', () => {
    for (const peer of peers.values()) clearTimeout(peer.timer);
    peers.clear();
    room.off(RoomEvent.DataReceived, receive);
    room.off(RoomEvent.ParticipantConnected, discover);
    room.off(RoomEvent.ParticipantActive, discover);
    room.off(RoomEvent.ParticipantDisconnected, forget);
  }, { once: true });

  return {
    sync,
    /** Shows the stroke at once and sends it after the ones before it. */
    draw(ink: Ink, points: number[]) {
      if (signal.aborted) return;
      const stroke = newStroke(ink, points, board.cutoff());
      board.merge([stroke]);
      void send({ strokes: [stroke] });
    },
    /** Clears the board for everyone: every stroke up to now, and up to the newest one here. */
    clear() {
      if (signal.aborted) return;
      const now = hexTime(Date.now());
      const newest = board.strokes().at(-1)?.id.slice(0, 12) ?? '';
      const cutoff = newest > now ? newest : now;
      board.merge([], { cutoff, source: 'me' });
      void send({ clear: cutoff });
    },
  };
}
