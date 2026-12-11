import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { ConnectionState, RoomEvent, type RemoteParticipant, type Room } from 'livekit-client';
import { hasHostRole } from '@/lib/meetings/api';
import { keeperOf } from './askProtocol';
import { collaborationAuthor, type CollaborationAuthor } from './collaborationAuthor';

// Breakout rooms inside one meeting. A host splits people into rooms; each device then lets only the
// people in its own room receive its picture and sound (the media server enforces that), stops
// receiving the others, and sends chat to its room only. The plan comes from hosts alone.

const TOPIC = 'concord.meeting.breakout.v1';
export const MAX_ROOMS = 10;
export const NOTE_LENGTH = 300;
const MAX_PACKET = 15 * 1024;
const MAX_PEOPLE = 500;
const DAY = 24 * 60 * 60 * 1000;
const RETRY_DELAYS = [400, 800, 1500, 2500, 4000, 6000, 8000];
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export interface BreakoutPlan {
  /** Raised by every change; the higher one wins, then the host whose identity sorts first. */
  rev: number;
  by: string;
  /** How many rooms are open; 0 when everyone is together. */
  rooms: number;
  /** Each person's room from 0; someone left out is in the main room. */
  assign: Record<string, number>;
  /** When the rooms close by themselves, on this device's clock. */
  ends?: number;
}

export type BreakoutEvent =
  | { type: 'moved'; room: number }
  | { type: 'closed' }
  | { type: 'note'; from: string; text: string }
  | { type: 'help'; from: CollaborationAuthor; room: number };

const CLOSED: BreakoutPlan = { rev: 0, by: '', rooms: 0, assign: {} };
export const MAIN_ROOM = -1;

/** The room someone is in, or MAIN_ROOM. */
export function roomOf(plan: BreakoutPlan, identity: string) {
  return plan.rooms ? plan.assign[identity] ?? MAIN_ROOM : MAIN_ROOM;
}

export function noteText(value: string) {
  return value.replace(/[\p{Cc}‪-‮⁦-⁩]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, NOTE_LENGTH);
}

function parsePlan(value: unknown, by: string): BreakoutPlan | undefined {
  if (!value || typeof value !== 'object') return;
  const { rev, rooms, assign, left } = value as Record<string, unknown>;
  if (typeof rev !== 'number' || !Number.isInteger(rev) || rev < 0 || typeof rooms !== 'number' || !Number.isInteger(rooms) ||
      rooms < 0 || rooms > MAX_ROOMS || !assign || typeof assign !== 'object' || Array.isArray(assign)) return;
  const entries = Object.entries(assign);
  if (entries.length > MAX_PEOPLE || !entries.every(([identity, room]) => identity.length <= 256 &&
      typeof room === 'number' && Number.isInteger(room) && room >= 0 && room < rooms)) return;
  const ends = typeof left === 'number' && Number.isFinite(left) && left >= 0 && left <= DAY ? Date.now() + left : undefined;
  return { rev, by, rooms, assign: rooms ? Object.fromEntries(entries) as Record<string, number> : {}, ends: rooms ? ends : undefined };
}

export class BreakoutRooms {
  readonly key = crypto.randomUUID();
  private plan = CLOSED;
  private listeners = new Set<() => void>();
  private watchers = new Set<(event: BreakoutEvent) => void>();
  private connection?: AbortController;
  private closing?: ReturnType<typeof setTimeout>;
  private permissions = '';
  /** Whether a host has told this device the plan since it came in. */
  private heard = false;
  constructor(readonly room: Room) {}

  snapshot = () => this.plan;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  /** Moves, closing, the host's messages and calls for help, for toasts. */
  watch = (watcher: (event: BreakoutEvent) => void) => {
    this.watchers.add(watcher);
    return () => { this.watchers.delete(watcher); };
  };
  private tell(event: BreakoutEvent) { this.watchers.forEach(watcher => watcher(event)); }
  private get me() { return this.room.localParticipant.identity; }
  private get host() { return hasHostRole(this.room.localParticipant.metadata); }
  private hosts() { return [...this.room.remoteParticipants.values()].filter(person => hasHostRole(person.metadata)).map(person => person.identity); }

  private publish(message: object, to?: string[]) {
    const data = encoder.encode(JSON.stringify(message));
    if (data.length > MAX_PACKET) throw new Error('Breakout packet exceeds limit');
    return this.room.localParticipant.publishData(data, { topic: TOPIC, reliable: true, destinationIdentities: to });
  }
  private wire(plan: BreakoutPlan) {
    return { rev: plan.rev, rooms: plan.rooms, assign: plan.assign, left: plan.ends ? Math.max(0, plan.ends - Date.now()) : undefined };
  }

  /** Who this device lets see and hear it, and whom it receives: its own room. */
  private apply = () => {
    if (this.room.state !== ConnectionState.Connected) return;
    const plan = this.plan;
    const mine = roomOf(plan, this.me);
    const remotes = [...this.room.remoteParticipants.values()];
    const mates = plan.rooms ? remotes.filter(person => roomOf(plan, person.identity) === mine).map(person => person.identity).sort() : undefined;
    const permissions = mates ? mates.join('\n') : '*';
    if (permissions !== this.permissions) {
      this.permissions = permissions;
      this.room.localParticipant.setTrackSubscriptionPermissions(!mates, mates?.map(participantIdentity => ({ participantIdentity, allowAll: true })));
    }
    for (const person of remotes) {
      const along = !plan.rooms || roomOf(plan, person.identity) === mine;
      for (const publication of person.trackPublications.values()) {
        if (publication.isDesired !== along) publication.setSubscribed(along);
      }
    }
  };

  private adopt(next: BreakoutPlan) {
    const current = this.plan;
    if (next.rev < current.rev || (next.rev === current.rev && (next.by === current.by || next.by > current.by))) return;
    const before = roomOf(current, this.me);
    const after = roomOf(next, this.me);
    this.plan = next;
    this.listeners.forEach(listener => listener());
    this.apply();
    clearTimeout(this.closing);
    // Any host here closes them when the time is up; the first to do so wins.
    if (next.rooms && next.ends && this.host) {
      this.closing = setTimeout(() => void this.close(), Math.max(0, next.ends - Date.now()));
    }
    if (current.rooms && !next.rooms) this.tell({ type: 'closed' });
    // The host who made the change knows where they are.
    else if (next.rooms && (!current.rooms || before !== after) && next.by !== this.me) this.tell({ type: 'moved', room: after });
  }

  private async change(rooms: number, assign: Record<string, number>, ends?: number) {
    if (!this.host || !this.connection) return false;
    const plan: BreakoutPlan = { rev: this.plan.rev + 1, by: this.me, rooms, assign: rooms ? assign : {}, ends: rooms ? ends : undefined };
    this.adopt(plan);
    try {
      await this.publish({ k: 'plan', plan: this.wire(plan) });
      return true;
    } catch {
      return false;
    }
  }

  /** Splits everyone but the hosts at random into `rooms` rooms, for `minutes` if given. */
  open(rooms: number, minutes?: number) {
    const people = [...this.room.remoteParticipants.values()].filter(person => !hasHostRole(person.metadata)).map(person => person.identity);
    for (let i = people.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [people[i], people[j]] = [people[j], people[i]];
    }
    const count = Math.max(1, Math.min(MAX_ROOMS, rooms));
    const assign = Object.fromEntries(people.map((identity, index) => [identity, index % count]));
    return this.change(count, assign, minutes ? Date.now() + minutes * 60_000 : undefined);
  }
  /** Puts someone in a room, or back in the main room. */
  move(identity: string, room: number) {
    if (!this.plan.rooms) return Promise.resolve(false);
    const assign = { ...this.plan.assign };
    if (room === MAIN_ROOM) delete assign[identity];
    else assign[identity] = room;
    return this.change(this.plan.rooms, assign, this.plan.ends);
  }
  close() { return this.plan.rooms ? this.change(0, {}) : Promise.resolve(false); }
  /** A short message from a host to every room. */
  async note(value: string) {
    const text = noteText(value);
    if (!this.host || !text || !this.connection) return false;
    try { await this.publish({ k: 'note', text }); return true; } catch { return false; }
  }
  /** Asks the hosts to come to this person's room. */
  async help() {
    const hosts = this.hosts();
    if (!hosts.length || roomOf(this.plan, this.me) === MAIN_ROOM || !this.connection) return false;
    try { await this.publish({ k: 'help' }, hosts); return true; } catch { return false; }
  }

  private receive = (payload: Uint8Array, sender?: RemoteParticipant, _kind?: unknown, topic?: string) => {
    if (topic !== TOPIC || !sender?.identity || payload.length > MAX_PACKET) return;
    let message: unknown;
    try { message = JSON.parse(decoder.decode(payload)); } catch { return; }
    if (!message || typeof message !== 'object' || Array.isArray(message)) return;
    const v = message as Record<string, unknown>;
    const fromHost = hasHostRole(sender.metadata);
    if (v.k === 'plan' && fromHost) {
      this.heard = true;
      const plan = parsePlan(v.plan, sender.identity);
      if (plan) this.adopt(plan);
    } else if (v.k === 'note' && fromHost && typeof v.text === 'string' && v.text.length <= NOTE_LENGTH * 2) {
      const text = noteText(v.text);
      if (text) this.tell({ type: 'note', from: collaborationAuthor(sender).name, text });
    } else if (v.k === 'help' && this.host && this.plan.rooms) {
      const room = roomOf(this.plan, sender.identity);
      if (room !== MAIN_ROOM) this.tell({ type: 'help', from: collaborationAuthor(sender), room });
    } else if (v.k === 'hello' && keeperOf(this.room) === this.me) {
      void this.publish({ k: 'plan', plan: this.wire(this.plan) }, [sender.identity]).catch(() => {});
    }
  };

  /** Someone who comes in asks the host for the plan, until a host answers. */
  private pull(signal: AbortSignal) {
    this.heard = false;
    let attempt = 0;
    const send = () => {
      const keeper = keeperOf(this.room);
      if (signal.aborted || this.heard || attempt === RETRY_DELAYS.length || !keeper || keeper === this.me) return;
      setTimeout(send, RETRY_DELAYS[attempt++]);
      void this.publish({ k: 'hello' }, [keeper]).catch(() => {});
    };
    setTimeout(send, 0);
  }

  listen = () => {
    const joined = () => this.apply();
    const change = (connection: ConnectionState) => {
      if (connection === ConnectionState.Connected && this.connection) return;
      this.connection?.abort();
      this.connection = undefined;
      this.room.off(RoomEvent.DataReceived, this.receive).off(RoomEvent.ParticipantConnected, joined)
        .off(RoomEvent.TrackPublished, joined).off(RoomEvent.ParticipantMetadataChanged, joined);
      if (connection === ConnectionState.Disconnected) {
        clearTimeout(this.closing);
        if (this.plan !== CLOSED) {
          this.plan = CLOSED;
          this.listeners.forEach(listener => listener());
        }
      }
      if (connection !== ConnectionState.Connected) return;
      this.connection = new AbortController();
      // After a reconnect the server may have forgotten this device's permissions: send them again.
      this.permissions = '';
      this.room.on(RoomEvent.DataReceived, this.receive).on(RoomEvent.ParticipantConnected, joined)
        .on(RoomEvent.TrackPublished, joined).on(RoomEvent.ParticipantMetadataChanged, joined);
      this.apply();
      this.pull(this.connection.signal);
    };
    this.room.on(RoomEvent.ConnectionStateChanged, change);
    change(this.room.state);
    return () => {
      this.room.off(RoomEvent.ConnectionStateChanged, change);
      change(ConnectionState.Disconnected);
    };
  };
}

/** The meeting's breakout rooms, as this device knows them. */
export function useBreakoutRooms(room: Room) {
  const rooms = useMemo(() => new BreakoutRooms(room), [room]);
  useEffect(() => rooms.listen(), [rooms]);
  const plan = useSyncExternalStore(rooms.subscribe, rooms.snapshot);
  return { rooms, plan };
}
