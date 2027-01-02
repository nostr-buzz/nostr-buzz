import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { ConnectionState, RoomEvent, Track, type Participant, type RemoteParticipant, type Room, type TrackPublication } from 'livekit-client';
import { hasHostRole } from '@/lib/meetings/api';
import { collaborationAuthor } from './collaborationAuthor';

// Pointing at and drawing on a shared screen. Each person owns their lines and sends them as they are
// drawn; someone new asks each owner for them. They go away with the share, or with their owner.

const TOPIC = 'concord.meeting.marks.v1';
/** Places are parts of the picture, not pixels: every viewer sees it at a size of their own. */
export const SPAN = 10_000;
/** How far the pen moves before the next place counts. */
const MIN_STEP = 25;
const MAX_NUMBERS = 800;
const MAX_MARKS = 100;
const CHUNK = 240;
const MAX_PACKET = 4096;
const SEND_MS = 60;
/** A pointer nobody moves for this long is gone; a pen's name leaves sooner. */
const POINTER_LIFE = 6000;
const PEN_LIFE = 1200;
/** One for each person, readable over any picture with the dark edge that every line has. */
export const MARK_COLORS = ['#f43f5e', '#38bdf8', '#a3e635', '#fb923c', '#c084fc', '#2dd4bf', '#f472b6', '#facc15'];
export const MARK_EDGE = 'rgba(12,10,9,0.65)';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export interface ScreenMark {
  key: string;
  id: number;
  from: string;
  color: number;
  /** Whose shared screen it is on. */
  screen: string;
  /** Alternating x/y, from 0 to SPAN. */
  points: number[];
}

export interface ScreenPointer {
  from: string;
  name: string;
  color: number;
  screen: string;
  x: number;
  y: number;
}

interface Snapshot { marks: ScreenMark[]; pointers: ScreenPointer[] }

const isPlace = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= SPAN;
const isCount = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;

/** A curve through the places, each corner rounded off like handwriting. A single tap is a dot. */
export function markPath(points: number[]): string {
  const last = points.length - 2;
  let d = `M${points[0]} ${points[1]}`;
  for (let i = 2; i < last; i += 2) d += `Q${points[i]} ${points[i + 1]} ${(points[i] + points[i + 2]) / 2} ${(points[i + 1] + points[i + 3]) / 2}`;
  return d + `L${points[last]} ${points[last + 1]}`;
}

export class ScreenMarks {
  private state: Snapshot = { marks: [], pointers: [] };
  private listeners = new Set<() => void>();
  private connection?: AbortController;
  private audience?: string[];
  private color?: number;
  private count = 0;
  private drawing?: number;
  /** How much of each of this person's lines the others have. */
  private sent = new Map<number, number>();
  // One message after another, so a line never arrives with its end before its start.
  private sending = Promise.resolve();
  private flushing?: ReturnType<typeof setTimeout>;
  private pointed = 0;
  /** People getting this person's lines again in a moment, and those asked for theirs. */
  private answering = new Set<string>();
  private asking = new Set<string>();
  private expiry = new Map<string, ReturnType<typeof setTimeout>>();
  constructor(readonly room: Room) {}

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }

  get me() { return this.room.localParticipant.identity; }
  /** The one who shares, and hosts, clear everyone's lines; the others their own. */
  clearsAll(screen: string) { return screen === this.me || hasHostRole(this.room.localParticipant.metadata); }

  /** In a breakout room, only its people get them. */
  setAudience(audience?: string[]) { this.audience = audience; }

  private publish(message: object, to = this.audience, reliable = true): Promise<void> {
    // Alone in a breakout room: nobody to send it to (no destinations would mean everyone).
    if (!this.connection || to?.length === 0) return Promise.resolve();
    return this.room.localParticipant.publishData(encoder.encode(JSON.stringify(message)), { topic: TOPIC, reliable, destinationIdentities: to });
  }
  private queue(task: () => Promise<void>) { this.sending = this.sending.then(task).catch(() => {}); }

  /** This person's color: the one fewest others are using. */
  private get ink() {
    if (this.color === undefined) {
      const used = new Map<number, number>();
      for (const { from, color } of [...this.state.marks, ...this.state.pointers]) if (from !== this.me) used.set(color, (used.get(color) ?? 0) + 1);
      const fewest = Math.min(...MARK_COLORS.map((_, color) => used.get(color) ?? 0));
      const free = MARK_COLORS.flatMap((_, color) => (used.get(color) ?? 0) === fewest ? [color] : []);
      this.color = free[Math.floor(Math.random() * free.length)];
    }
    return this.color;
  }

  private own(id?: number) { return this.state.marks.find(mark => mark.from === this.me && mark.id === id); }

  /** Adds a mark, keeping each person's newest. */
  private put(mark: ScreenMark) {
    const known = this.state.marks.some(({ key }) => key === mark.key);
    if (known) { this.update({ marks: this.state.marks.map(old => old.key === mark.key ? mark : old) }); return; }
    const theirs = this.state.marks.filter(({ from }) => from === mark.from);
    const dropped = theirs.length >= MAX_MARKS ? theirs[0] : undefined;
    this.update({ marks: [...this.state.marks.filter(old => old !== dropped), mark] });
  }

  begin(screen: string, x: number, y: number) {
    const id = ++this.count;
    this.drawing = id;
    this.sent.set(id, 0);
    this.put({ key: this.me + '/' + id, id, from: this.me, color: this.ink, screen, points: [x, y] });
    this.flushSoon();
  }

  extend(places: [number, number][]) {
    const mark = this.own(this.drawing);
    // Cleared by someone while it was being drawn.
    if (!mark) return;
    const points = [...mark.points];
    for (const [x, y] of places) {
      const last = points.length - 2;
      if (Math.hypot(x - points[last], y - points[last + 1]) >= MIN_STEP) points.push(x, y);
    }
    if (points.length === mark.points.length) return;
    this.put({ ...mark, points: points.slice(0, MAX_NUMBERS) });
    this.flushSoon();
    // A very long line goes on as another one, from where this one stops.
    if (points.length >= MAX_NUMBERS) {
      this.flush();
      this.begin(mark.screen, points[MAX_NUMBERS - 2], points[MAX_NUMBERS - 1]);
    }
  }

  end() {
    this.flush();
    this.drawing = undefined;
  }

  private flushSoon() { this.flushing ??= setTimeout(() => this.flush(), SEND_MS); }
  private flush() {
    clearTimeout(this.flushing);
    this.flushing = undefined;
    const id = this.drawing;
    if (id === undefined) return;
    this.queue(async () => {
      for (;;) {
        const mark = this.own(id);
        const at = this.sent.get(id) ?? 0;
        if (!mark || at >= mark.points.length) return;
        const p = mark.points.slice(at, at + CHUNK);
        await this.publish({ k: 'draw', s: mark.screen, i: id, c: mark.color, at, p });
        this.sent.set(id, at + p.length);
      }
    });
  }

  /** Everything of this person's, for someone new or after a drop. */
  private resend(to?: string[]) {
    this.queue(async () => {
      for (const mark of this.state.marks.filter(({ from }) => from === this.me)) {
        const until = this.sent.get(mark.id) ?? 0;
        for (let at = 0; at < until; at += CHUNK) {
          await this.publish({ k: 'draw', s: mark.screen, i: mark.id, c: mark.color, at, p: mark.points.slice(at, Math.min(until, at + CHUNK)) }, to);
        }
      }
    });
  }

  /** At most once a second for each person, however often they ask. */
  private answer(to: string) {
    if (this.answering.has(to)) { this.answering.add(to + '/again'); return; }
    if (this.audience && !this.audience.includes(to)) return;
    this.answering.add(to);
    this.resend([to]);
    setTimeout(() => {
      // They asked again meanwhile, perhaps for what was drawn since.
      if (this.answering.delete(to + '/again') && this.answering.delete(to)) this.answer(to);
      else this.answering.delete(to);
    }, 1000);
  }

  /** A piece of someone's line never came: ask for it once the rest is here. */
  private ask(from: string) {
    if (this.asking.has(from)) return;
    this.asking.add(from);
    setTimeout(() => {
      this.asking.delete(from);
      void this.publish({ k: 'hello' }, [from]).catch(() => {});
    }, 500);
  }

  undo(screen: string) {
    const mark = this.state.marks.findLast(({ from, screen: on }) => from === this.me && on === screen);
    if (!mark) return;
    this.remove(({ key }) => key === mark.key);
    this.queue(() => this.publish({ k: 'undo', i: mark.id }));
  }

  clear(screen: string) {
    const all = this.clearsAll(screen);
    this.remove(mark => mark.screen === screen && (all || mark.from === this.me));
    this.queue(() => this.publish({ k: 'clear', s: screen, all }));
  }

  private remove(gone: (mark: ScreenMark) => boolean) {
    for (const mark of this.state.marks) if (mark.from === this.me && gone(mark)) this.sent.delete(mark.id);
    if (this.state.marks.some(gone)) this.update({ marks: this.state.marks.filter(mark => !gone(mark)) });
  }

  /** Where this person points, for the others. Lost ones are not worth sending again: the next is on its way. */
  point(screen: string, x: number, y: number) {
    const now = performance.now();
    if (now - this.pointed < SEND_MS) return;
    this.pointed = now;
    void this.publish({ k: 'at', s: screen, c: this.ink, x, y }, undefined, false).catch(() => {});
  }
  pointEnd() { void this.publish({ k: 'off' }).catch(() => {}); }

  private showPointer(pointer: ScreenPointer, life: number) {
    clearTimeout(this.expiry.get(pointer.from));
    this.expiry.set(pointer.from, setTimeout(() => this.hidePointer(pointer.from), life));
    const known = this.state.pointers.some(({ from }) => from === pointer.from);
    this.update({ pointers: known ? this.state.pointers.map(old => old.from === pointer.from ? pointer : old) : [...this.state.pointers, pointer] });
  }
  private hidePointer(from: string) {
    clearTimeout(this.expiry.get(from));
    this.expiry.delete(from);
    if (this.state.pointers.some(pointer => pointer.from === from)) this.update({ pointers: this.state.pointers.filter(pointer => pointer.from !== from) });
  }

  private receive = (payload: Uint8Array, sender?: RemoteParticipant, _kind?: unknown, topic?: string) => {
    if (topic !== TOPIC || !sender?.identity || payload.length > MAX_PACKET) return;
    let message: unknown;
    try { message = JSON.parse(decoder.decode(payload)); } catch { return; }
    if (!message || typeof message !== 'object' || Array.isArray(message)) return;
    const v = message as Record<string, unknown>;
    const from = sender.identity;
    if (v.k === 'hello') { this.answer(from); return; }
    if (v.k === 'off') { this.hidePointer(from); return; }
    if (v.k === 'undo') { this.remove(mark => mark.from === from && mark.id === v.i); return; }
    const screen = v.s;
    if (typeof screen !== 'string' || (screen !== this.me && !this.room.remoteParticipants.has(screen))) return;
    if (v.k === 'clear') {
      const all = v.all === true && (from === screen || hasHostRole(sender.metadata));
      this.remove(mark => mark.screen === screen && (all || mark.from === from));
      return;
    }
    if (!isCount(v.c, MARK_COLORS.length - 1)) return;
    const { name } = collaborationAuthor(sender);
    if (v.k === 'at' && isPlace(v.x) && isPlace(v.y)) {
      this.showPointer({ from, name, color: v.c, screen, x: v.x, y: v.y }, POINTER_LIFE);
    } else if (v.k === 'draw' && isCount(v.i, Number.MAX_SAFE_INTEGER) && isCount(v.at, MAX_NUMBERS) && v.at % 2 === 0 &&
        Array.isArray(v.p) && v.p.length > 0 && v.p.length % 2 === 0 && v.at + v.p.length <= MAX_NUMBERS && v.p.every(isPlace)) {
      const key = from + '/' + v.i;
      const before = this.state.marks.find(mark => mark.key === key);
      const have = before?.points.length ?? 0;
      // What comes before it is not here: lost, or cleared, and then its owner no longer has it either.
      if (v.at > have) { this.ask(from); return; }
      if (v.at + v.p.length <= have) return;
      this.put({ key, id: v.i, from, color: v.c, screen, points: [...(before?.points.slice(0, v.at) ?? []), ...v.p] });
      // Lines sent again for a newcomer come from nobody's hand just now.
      if (v.at > 0 || v.p.length < CHUNK / 4) this.showPointer({ from, name, color: v.c, screen, x: v.p[v.p.length - 2], y: v.p[v.p.length - 1] }, PEN_LIFE);
    }
  };

  listen = () => {
    // Sent without being asked too: what a newcomer says is not heard until the others know they are here.
    const joined = (participant: RemoteParticipant) => this.answer(participant.identity);
    const gone = (identity: string) => {
      this.remove(mark => mark.from === identity || mark.screen === identity);
      this.hidePointer(identity);
    };
    const left = (participant: RemoteParticipant) => gone(participant.identity);
    const stopped = (publication: TrackPublication, participant: Participant) => {
      if (publication.source !== Track.Source.ScreenShare) return;
      this.remove(mark => mark.screen === participant.identity);
      for (const pointer of this.state.pointers) if (pointer.screen === participant.identity) this.hidePointer(pointer.from);
    };
    const change = (connection: ConnectionState) => {
      if (connection === ConnectionState.Connected && this.connection) return;
      this.connection?.abort();
      this.connection = undefined;
      this.room.off(RoomEvent.DataReceived, this.receive).off(RoomEvent.ParticipantConnected, joined)
        .off(RoomEvent.ParticipantDisconnected, left).off(RoomEvent.TrackUnpublished, stopped).off(RoomEvent.LocalTrackUnpublished, stopped);
      if (connection === ConnectionState.Disconnected) {
        clearTimeout(this.flushing);
        this.flushing = undefined;
        for (const timer of this.expiry.values()) clearTimeout(timer);
        this.expiry.clear();
        this.sent.clear();
        this.update({ marks: [], pointers: [] });
      }
      if (connection !== ConnectionState.Connected) return;
      this.connection = new AbortController();
      this.room.on(RoomEvent.DataReceived, this.receive).on(RoomEvent.ParticipantConnected, joined)
        .on(RoomEvent.ParticipantDisconnected, left).on(RoomEvent.TrackUnpublished, stopped).on(RoomEvent.LocalTrackUnpublished, stopped);
      // New here: everyone sends theirs. Back after a drop: the others may have forgotten this person's too.
      const { signal } = this.connection;
      const hello = () => { if (!signal.aborted) this.queue(() => this.publish({ k: 'hello' })); };
      hello();
      // Once more, in case they had not seen this person arrive yet, or something was lost while the way opened.
      setTimeout(() => { hello(); if (!signal.aborted) this.resend(); }, 2000);
      this.resend();
    };
    this.room.on(RoomEvent.ConnectionStateChanged, change);
    change(this.room.state);
    return () => {
      this.room.off(RoomEvent.ConnectionStateChanged, change);
      change(ConnectionState.Disconnected);
    };
  };

  /** The same lines in a recording, over the picture drawn at `rect`. */
  paint = (context: CanvasRenderingContext2D, screen: string, rect: { x: number; y: number; width: number; height: number }) => {
    const { marks, pointers } = this.state;
    const line = (points: number[], color: number, width: number) => {
      const path = new Path2D();
      path.addPath(new Path2D(markPath(points)), new DOMMatrix([rect.width / SPAN, 0, 0, rect.height / SPAN, rect.x, rect.y]));
      context.strokeStyle = MARK_EDGE;
      context.lineWidth = width + 3;
      context.stroke(path);
      context.strokeStyle = MARK_COLORS[color];
      context.lineWidth = width;
      context.stroke(path);
    };
    context.save();
    context.lineCap = 'round';
    context.lineJoin = 'round';
    for (const mark of marks) if (mark.screen === screen) line(mark.points, mark.color, 4);
    for (const pointer of pointers) if (pointer.screen === screen) line([pointer.x, pointer.y], pointer.color, 14);
    context.restore();
  };
}

export const ScreenMarksContext = createContext<ScreenMarks | undefined>(undefined);

/** The meeting's marks, as this device knows them. */
export function useScreenMarks(room: Room, audience?: string[]) {
  const session = useMemo(() => new ScreenMarks(room), [room]);
  useEffect(() => session.listen(), [session]);
  useEffect(() => { session.setAudience(audience); }, [session, audience]);
  return session;
}

const nothing: Snapshot = { marks: [], pointers: [] };
const silent = () => () => undefined;
const empty = () => nothing;

/** What is on one person's shared screen now. */
export function useMarksOn(screen?: string) {
  const session = useContext(ScreenMarksContext);
  const { marks, pointers } = useSyncExternalStore(session?.subscribe ?? silent, session?.snapshot ?? empty);
  return { session, marks: marks.filter(mark => mark.screen === screen), pointers: pointers.filter(pointer => pointer.screen === screen) };
}
