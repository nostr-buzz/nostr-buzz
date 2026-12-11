import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { ConnectionState, RoomEvent, type RemoteParticipant, type Room } from 'livekit-client';
import { hasHostRole } from '@/lib/meetings/api';
import { collaborationAuthor } from './collaborationAuthor';

// Raised hands and quick emoji reactions in a meeting. A hand stays up until its owner lowers it,
// speaks for a moment, or a host lowers it; reactions float over the person's picture for a few seconds.

const TOPIC = 'concord.meeting.react.v1';
export const REACTIONS = ['👍', '👏', '❤️', '😂', '😮', '🎉', '🙏', '🤔'] as const;
const LIFE = 3200;
const MAX_SHOWN = 40;
const SPOKE = 1500;
const DAY = 24 * 60 * 60 * 1000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export interface RaisedHand {
  identity: string;
  /** When it went up, on this device's clock: hands are listed in that order. */
  at: number;
}

export interface Reaction {
  id: number;
  identity: string;
  emoji: string;
}

interface Snapshot {
  handUp: boolean;
  hands: RaisedHand[];
  reactions: Reaction[];
}

export type ReactionEvent =
  | { type: 'raised'; identity: string; name: string }
  | { type: 'lowered'; by: 'host' | 'speaking' };

const isReaction = (value: unknown): value is string => typeof value === 'string' && (REACTIONS as readonly string[]).includes(value);

export class MeetingReactions {
  readonly key = crypto.randomUUID();
  private state: Snapshot = { handUp: false, hands: [], reactions: [] };
  private listeners = new Set<() => void>();
  private watchers = new Set<(event: ReactionEvent) => void>();
  private connection?: AbortController;
  private raisedAt = 0;
  private lastSent = -Infinity;
  private lastHeard = new Map<string, number>();
  private count = 0;
  private speaking?: ReturnType<typeof setTimeout>;
  private audience?: string[];
  constructor(readonly room: Room) {}

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  /** Hands going up, for hosts, and this person's hand coming down by itself. */
  watch = (watcher: (event: ReactionEvent) => void) => {
    this.watchers.add(watcher);
    return () => { this.watchers.delete(watcher); };
  };
  private tell(event: ReactionEvent) { this.watchers.forEach(watcher => watcher(event)); }
  private update(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }
  private get me() { return this.room.localParticipant.identity; }
  get isHost() { return hasHostRole(this.room.localParticipant.metadata); }

  private publish(message: object, to?: string[]) {
    return this.room.localParticipant.publishData(encoder.encode(JSON.stringify(message)), { topic: TOPIC, reliable: true, destinationIdentities: to });
  }

  private setHand(identity: string, up: boolean, since = 0) {
    const raised = this.state.hands.some(hand => hand.identity === identity);
    if (up === raised) return;
    const hands = up
      ? [...this.state.hands, { identity, at: Date.now() - since }].sort((a, b) => a.at - b.at)
      : this.state.hands.filter(hand => hand.identity !== identity);
    this.update({ hands });
  }

  /** Raises or lowers this person's hand and tells the room. */
  raise(up: boolean) {
    if (this.state.handUp === up) return;
    clearTimeout(this.speaking);
    this.speaking = undefined;
    this.raisedAt = Date.now();
    this.update({ handUp: up });
    this.setHand(this.me, up);
    if (this.connection) void this.publish({ k: 'hand', up }).catch(() => {});
  }

  /** In a breakout room, reactions go to its people only; hands are the whole meeting's line. */
  setAudience(audience?: string[]) { this.audience = audience; }

  /** Sends a reaction to everyone in this person's room, at most four a second. */
  react(emoji: string) {
    if (!isReaction(emoji) || !this.connection) return;
    const now = performance.now();
    if (now - this.lastSent < 250) return;
    this.lastSent = now;
    this.show(this.me, emoji);
    // Alone in a breakout room: nobody to send it to (no destinations would mean everyone).
    if (this.audience?.length === 0) return;
    void this.publish({ k: 'react', emoji }, this.audience).catch(() => {});
  }

  /** A host lowers other people's hands. */
  lower(identities: string[]) {
    if (!this.isHost || !identities.length) return;
    if (identities.includes(this.me)) this.raise(false);
    const others = identities.filter(identity => identity !== this.me);
    if (!others.length) return;
    for (const identity of others) this.setHand(identity, false);
    if (this.connection) void this.publish({ k: 'lower', who: others }).catch(() => {});
  }

  private show(identity: string, emoji: string) {
    const reaction = { id: ++this.count, identity, emoji };
    this.update({ reactions: [...this.state.reactions.slice(-(MAX_SHOWN - 1)), reaction] });
    setTimeout(() => {
      if (this.state.reactions.includes(reaction)) this.update({ reactions: this.state.reactions.filter(item => item !== reaction) });
    }, LIFE);
  }

  private receive = (payload: Uint8Array, sender?: RemoteParticipant, _kind?: unknown, topic?: string) => {
    if (topic !== TOPIC || !sender?.identity || payload.length > 4096) return;
    let message: unknown;
    try { message = JSON.parse(decoder.decode(payload)); } catch { return; }
    if (!message || typeof message !== 'object' || Array.isArray(message)) return;
    const v = message as Record<string, unknown>;
    if (v.k === 'hand' && typeof v.up === 'boolean') {
      // Someone saying again, for a newcomer, that their hand has been up for a while.
      const since = typeof v.since === 'number' && Number.isFinite(v.since) && v.since > 0 && v.since < DAY ? v.since : 0;
      const fresh = v.up && !since && !this.state.hands.some(hand => hand.identity === sender.identity);
      this.setHand(sender.identity, v.up, since);
      if (fresh) this.tell({ type: 'raised', identity: sender.identity, name: collaborationAuthor(sender).name });
    } else if (v.k === 'react' && isReaction(v.emoji)) {
      const now = performance.now();
      if (now - (this.lastHeard.get(sender.identity) ?? -Infinity) < 200) return;
      this.lastHeard.set(sender.identity, now);
      this.show(sender.identity, v.emoji);
    } else if (v.k === 'lower' && hasHostRole(sender.metadata) && Array.isArray(v.who) && v.who.length <= 500) {
      for (const who of v.who) {
        if (typeof who !== 'string') continue;
        if (who !== this.me) this.setHand(who, false);
        else if (this.state.handUp) {
          this.raise(false);
          this.tell({ type: 'lowered', by: 'host' });
        }
      }
    }
  };

  listen = () => {
    // Someone new does not know whose hand is up: say it again, and once more in case they were not listening yet.
    const joined = (participant: RemoteParticipant) => {
      if (!this.state.handUp) return;
      const say = () => {
        if (this.state.handUp && this.connection) {
          void this.publish({ k: 'hand', up: true, since: Math.max(1, Date.now() - this.raisedAt) }, [participant.identity]).catch(() => {});
        }
      };
      say();
      setTimeout(say, 2000);
    };
    const left = (participant: RemoteParticipant) => {
      this.setHand(participant.identity, false);
      this.lastHeard.delete(participant.identity);
    };
    // Like Google Meet: a hand comes down once its owner has been speaking for a moment.
    const spoke = () => {
      const talking = this.room.localParticipant.isSpeaking;
      if (!this.state.handUp || !talking) {
        clearTimeout(this.speaking);
        this.speaking = undefined;
        return;
      }
      this.speaking ??= setTimeout(() => {
        this.speaking = undefined;
        if (this.state.handUp && this.room.localParticipant.isSpeaking) {
          this.raise(false);
          this.tell({ type: 'lowered', by: 'speaking' });
        }
      }, SPOKE);
    };
    const change = (connection: ConnectionState) => {
      if (connection === ConnectionState.Connected && this.connection) return;
      this.connection?.abort();
      this.connection = undefined;
      this.room.off(RoomEvent.DataReceived, this.receive).off(RoomEvent.ParticipantConnected, joined)
        .off(RoomEvent.ParticipantDisconnected, left).off(RoomEvent.ActiveSpeakersChanged, spoke);
      if (connection === ConnectionState.Disconnected) {
        clearTimeout(this.speaking);
        this.speaking = undefined;
        this.update({ handUp: false, hands: [], reactions: [] });
      }
      if (connection !== ConnectionState.Connected) return;
      this.connection = new AbortController();
      this.room.on(RoomEvent.DataReceived, this.receive).on(RoomEvent.ParticipantConnected, joined)
        .on(RoomEvent.ParticipantDisconnected, left).on(RoomEvent.ActiveSpeakersChanged, spoke);
      // Back after a drop: the others may have forgotten this hand.
      if (this.state.handUp) void this.publish({ k: 'hand', up: true, since: Math.max(1, Date.now() - this.raisedAt) }).catch(() => {});
    };
    this.room.on(RoomEvent.ConnectionStateChanged, change);
    change(this.room.state);
    return () => {
      this.room.off(RoomEvent.ConnectionStateChanged, change);
      change(ConnectionState.Disconnected);
    };
  };
}

/** The meeting's hands and reactions, as this device knows them. */
export function useMeetingReactions(room: Room, audience?: string[]) {
  const session = useMemo(() => new MeetingReactions(room), [room]);
  useEffect(() => session.listen(), [session]);
  useEffect(() => { session.setAudience(audience); }, [session, audience]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  return { session, state };
}

/** Hands and reactions of the people on this stage, for their tiles. */
export const ReactionsContext = createContext<{ hands: RaisedHand[]; reactions: Reaction[] }>({ hands: [], reactions: [] });

/** One person's raised hand (its place in line) and their reactions now in the air. */
export function useTileReactions(identity: string) {
  const { hands, reactions } = useContext(ReactionsContext);
  const place = hands.findIndex(hand => hand.identity === identity);
  return { hand: place < 0 ? undefined : place + 1, hands: hands.length, reactions: reactions.filter(reaction => reaction.identity === identity) };
}
