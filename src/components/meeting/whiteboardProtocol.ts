import { t } from '@/lib/i18n';
import { RoomEvent, type RemoteParticipant, type Room } from 'livekit-client';

export const BOARD_WIDTH = 1000;
export const BOARD_HEIGHT = 600;
export const MAX_POINTS = 128;
export const MAX_STROKES = 96;
export const INKS = { Ink: '#172554', Blue: '#1d4ed8', Berry: '#be185d', Green: '#047857' };
export type Ink = keyof typeof INKS;
export interface Stroke {
  id: string;
  ink: Ink;
  points: number[]; // Alternating x/y in the shared SVG viewBox.
}

const TOPIC = 'concord.meeting.board.v1';
const BATCH = 8;
const MAX_PACKET = 12 * 1024;
const STROKE_ID = /^[0-9a-f]{12}-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_PEERS = 32;
const RETRY_DELAYS = [400, 800, 1500, 2500, 4000, 6000, 8000];
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export function newStroke(ink: Ink, points: number[]): Stroke {
  return { id: Date.now().toString(16).padStart(12, '0') + '-' + crypto.randomUUID(), ink, points };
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
// conflicting copies. Replaying overlapping snapshots cannot undo newer work.
export function mergeStrokes(current: Stroke[], incoming: Stroke[]): Stroke[] {
  const byId = new Map(current.map(stroke => [stroke.id, stroke]));
  for (const stroke of incoming) {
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
  return Array.isArray(ids) && ids.length <= MAX_STROKES && ids.every(id => typeof id === 'string' && STROKE_ID.test(id));
}

function covers(strokes: Stroke[], ids: string[]) {
  const retained = new Set(strokes.map(s => s.id));
  // An ID below our retention floor has already been superseded in the bounded union.
  return ids.every(id => retained.has(id) || (strokes.length === MAX_STROKES && id < strokes[0].id));
}

export function openWhiteboard(room: Room, signal: AbortSignal, read: () => Stroke[],
  merge: (strokes: Stroke[]) => void, report: (message: string) => void) {
  const peers = new Map<string, PeerSync>();
  let pendingPens = 0;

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
    const send = () => {
      if (signal.aborted || peer.request !== request) return;
      if (attempt === RETRY_DELAYS.length) {
        peer.request = undefined;
        report(t('A participant has not confirmed the whiteboard. Use Sync board to retry.'));
        return;
      }
      const ids = read().map(s => s.id);
      peer.timer = setTimeout(send, RETRY_DELAYS[attempt++]);
      // The next attempt covers both explicit send failures and silent drops.
      void publish({ request: true, token: request, ids }, identity).catch(() => {});
    };
    peer.timer = setTimeout(send, 0);
  }

  async function answer(identity: string, peer: PeerSync, token: string) {
    if (peer.answering || performance.now() - peer.lastAnswer < 350) return;
    peer.answering = true;
    peer.lastAnswer = performance.now();
    const snapshot = read();
    try {
      for (let i = 0; i < snapshot.length; i += BATCH) {
        if (peers.get(identity) !== peer) return;
        await publish({ strokes: snapshot.slice(i, i + BATCH) }, identity);
      }
      if (peers.get(identity) === peer) {
        await publish({ ack: token, ids: snapshot.map(s => s.id) }, identity);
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
      if (batch.every((s): s is Stroke => s !== undefined)) merge(batch);
      return;
    }
    if (!('ids' in msg) || !validIds(msg.ids)) return;
    const peer = peerState(identity);
    if (!peer) return;
    if ('request' in msg && msg.request === true && 'token' in msg && typeof msg.token === 'string' &&
        /^[0-9a-f-]{36}$/.test(msg.token)) {
      void answer(identity, peer, msg.token);
      // A returning peer can have strokes that nobody else retained during its absence.
      if (!covers(read(), msg.ids)) pull(identity);
    } else if ('ack' in msg && peer.request && msg.ack === peer.request && covers(read(), msg.ids)) {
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
    async draw(stroke: Stroke) {
      if (signal.aborted) return;
      if (pendingPens >= 4) { report(t('The whiteboard is still sending. Try that stroke again.')); return; }
      pendingPens++;
      try {
        await publish({ strokes: [stroke] });
        if (!signal.aborted) merge([stroke]);
      } catch { failed(); }
      finally { pendingPens--; }
    },
  };
}
