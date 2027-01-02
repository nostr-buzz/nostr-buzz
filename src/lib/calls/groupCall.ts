/**
 * A call for more than two. The call itself is a meeting; this is the ringing around it: who is
 * being called and what each of them said, and which meeting to go into without its lobby.
 */
import { replyKey, watchCallReply } from '@/lib/calls/callReply';
import { mintRoomCall, ROOM_RING_SECONDS, type RoomPhase } from '@/lib/calls/roomKeys';
import type { CallSignal, GroupCall } from '@/lib/calls/protocol';

/** The meeting holds 32 with the caller. Larger groups are told by the group's message alone. */
export const MAX_GROUP_RING = 31;

export type RingAnswer = 'calling' | 'ringing' | 'joined' | 'declined' | 'busy' | 'silent';
/** One person being called. Each ring has an id of its own, so "Ring again" is not taken for the one already over. */
export interface Rung { answer: RingAnswer; callId: string; chat?: string; video: boolean }
export interface Ringer {
  send(to: string, phase: RoomPhase, callId: string, video: boolean, group: GroupCall): Promise<boolean>;
  /** How it went with someone who was called outside a group: for the call's row in their chat. */
  note?(callId: string, answer: RingAnswer): void;
}
export interface GroupRing { room: string; people: Readonly<Record<string, Rung>> }

interface Entry { room: string; video: boolean; microphone?: boolean }

let ring: GroupRing | undefined;
let ringer: Ringer | undefined;
let live: string | undefined;
let entry: Entry | undefined;
/** Where a meeting was called from, and the name its people see. The meeting service is never told. */
const places = new Map<string, { chat: string; title: string }>();
const listeners = new Set<() => void>();

const changed = () => { for (const listener of listeners) listener(); };

export function subscribeGroupCall(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const groupRing = (): GroupRing | undefined => ring;

/** The meeting this page is in. */
export const liveMeeting = (): string | undefined => live;
export function setLiveMeeting(slug: string, joined: boolean): void {
  if (joined ? live === slug : live !== slug) return;
  live = joined ? slug : undefined;
  changed();
}

/** The next visit to this meeting's page goes straight in, microphone on. Leaving it goes back to `chat`. */
export function openGroupCall({ chat, title, ...next }: Entry & { chat: string; title: string }): void {
  places.set(next.room, { chat, title });
  entry = next;
}
export const groupCallPlace = (room: string): { chat: string; title: string } | undefined => places.get(room);

/** Whether to go straight in, once. */
export function takeEntry(room: string): Entry | undefined {
  if (entry?.room !== room) return undefined;
  const next = entry;
  entry = undefined;
  return next;
}

const isWaiting = ({ answer }: Rung) => answer === 'calling' || answer === 'ringing';

function answered(pubkey: string, callId: string, answer: RingAnswer): void {
  const person = ring?.people[pubkey];
  if (!ring || person?.callId !== callId || person.answer === 'joined' || person.answer === answer) return;
  // Another of their devices may still be ringing.
  if (answer === 'ringing' && person.answer !== 'calling') return;
  ring = { ...ring, people: { ...ring.people, [pubkey]: { ...person, answer } } };
  if (!person.chat && answer !== 'ringing') ringer?.note?.(callId, answer);
  changed();
}

/** Rings people into a meeting, next to those already being called. */
export function ringGroup({ room, chat }: GroupCall, people: readonly string[], video: boolean, by: Ringer): void {
  ringer = by;
  const calls = people.map((pubkey) => [pubkey, { answer: 'calling', callId: mintRoomCall().callId, chat, video }] as [string, Rung]);
  ring = { room, people: { ...(ring?.room === room ? ring.people : {}), ...Object.fromEntries(calls) } };
  changed();
  // A few at a time: each one is sealed and signed on its own.
  const queue = [...calls];
  const next = async (): Promise<void> => {
    for (let call = queue.shift(); call; call = queue.shift()) {
      const [to, { callId }] = call;
      const waits = () => ring?.people[to]?.callId === callId && isWaiting(ring.people[to]);
      if (!waits()) continue;
      // Everyone has the whole time to answer, from their own offer on.
      const controller = new AbortController();
      setTimeout(() => {
        controller.abort();
        if (waits()) answered(to, callId, 'silent');
      }, ROOM_RING_SECONDS * 1000);
      if (!await by.send(to, 'offer', callId, video, { room, chat }).catch(() => false) || !waits()) continue;
      // A phone whose app is closed rings and declines without a key to say so.
      void watchCallReply(replyKey(callId, to), controller.signal, (reply) => {
        if (!waits()) { controller.abort(); return; }
        answered(to, callId, reply);
        // Their other devices stop ringing too.
        if (reply === 'declined') void by.send(to, 'end', callId, video, { room, chat }).catch(() => false);
      });
    }
  };
  for (let i = 0; i < 4; i++) void next();
}

/** Rings those who did not answer once more. */
export function ringAgain(): void {
  if (!ring || !ringer) return;
  const silent = Object.entries(ring.people).filter(([, { answer }]) => answer === 'silent');
  // Those of the group, then those who were added by hand.
  for (const chat of new Set(silent.map(([, person]) => person.chat))) {
    const people = silent.filter(([, person]) => person.chat === chat);
    ringGroup({ room: ring.room, chat }, people.map(([pubkey]) => pubkey), people.some(([, { video }]) => video), ringer);
  }
}

const ANSWERS: Partial<Record<CallSignal['type'], RingAnswer>> = { ringing: 'ringing', answer: 'joined', reject: 'declined', busy: 'busy' };

/** What someone who is being called said. */
export function noteGroupSignal({ callId, from, type, group }: CallSignal): void {
  const answer = ANSWERS[type];
  if (group && answer && ring?.room === group.room) answered(from, callId, answer);
}

/** The caller left. With nobody in the call, the phones stop ringing; `occupied` says others are still there. */
export function leaveGroupRing(room: string, occupied = false): void {
  if (ring?.room !== room) return;
  const people = Object.entries(ring.people);
  ring = undefined;
  changed();
  if (occupied || people.some(([, { answer }]) => answer === 'joined')) return;
  for (const [to, person] of people) {
    if (!isWaiting(person)) continue;
    if (!person.chat) ringer?.note?.(person.callId, 'silent');
    void ringer?.send(to, 'end', person.callId, person.video, { room, chat: person.chat }).catch(() => false);
  }
}
