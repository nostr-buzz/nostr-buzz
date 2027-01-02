/**
 * A call to a whole group. The call itself is a meeting; this is the ringing around it: who is
 * being called and what each of them said, and which meeting to go into without its lobby.
 */
import { mintRoomCall, ROOM_RING_SECONDS, type RoomPhase } from '@/lib/calls/roomKeys';
import type { CallSignal, GroupCall } from '@/lib/calls/protocol';

/** More people than this are told by the group's message alone. */
export const MAX_GROUP_RING = 32;

export type RingAnswer = 'calling' | 'ringing' | 'joined' | 'declined' | 'busy';
type Send = (to: string, phase: RoomPhase, callId: string, video: boolean, group: GroupCall) => Promise<boolean>;

export interface GroupRing {
  group: GroupCall;
  callId: string;
  video: boolean;
  people: Readonly<Record<string, RingAnswer>>;
  /** False once the time to answer is over. */
  live: boolean;
}

let ring: GroupRing | undefined;
let sender: Send | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let live: string | undefined;
let entry: { room: string; video: boolean } | undefined;
/** Whose call a meeting is. The meeting service is never told the group's name. */
const places = new Map<string, { chat: string; title: string }>();
const listeners = new Set<() => void>();

function set(next: GroupRing | undefined): void {
  ring = next;
  for (const listener of listeners) listener();
}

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
  for (const listener of listeners) listener();
}

/** The next visit to this meeting's page goes straight in, microphone on. */
export function openGroupCall({ room, chat, title, video }: GroupCall & { title: string; video: boolean }): void {
  places.set(room, { chat, title });
  entry = { room, video };
}
export const groupCallPlace = (room: string): { chat: string; title: string } | undefined => places.get(room);

/** Whether to go straight in, once. */
export function takeEntry(room: string): { video: boolean } | undefined {
  if (entry?.room !== room) return undefined;
  const { video } = entry;
  entry = undefined;
  return { video };
}

const waiting = (people: GroupRing['people']) => Object.keys(people).filter((pubkey) => people[pubkey] === 'calling' || people[pubkey] === 'ringing');

export function ringGroup(group: GroupCall, people: readonly string[], video: boolean, send: Send): void {
  clearTimeout(timer);
  // Every ring has an id of its own, so "Ring again" is not taken for the one already over.
  const { callId } = mintRoomCall();
  sender = send;
  const before = ring?.group.room === group.room ? ring.people : {};
  set({ group, callId, video, live: true, people: { ...before, ...Object.fromEntries(people.map((pubkey) => [pubkey, 'calling'])) } });
  timer = setTimeout(() => { if (ring?.callId === callId) set({ ...ring, live: false }); }, ROOM_RING_SECONDS * 1000);
  // A few at a time: each one is sealed and signed on its own.
  const queue = [...people];
  const next = async (): Promise<void> => {
    for (let to = queue.shift(); to && ring?.callId === callId; to = queue.shift()) await send(to, 'offer', callId, video, group).catch(() => false);
  };
  for (let i = 0; i < 4; i++) void next();
}

/** Rings those who did not answer once more. */
export function ringAgain(): void {
  if (ring && sender && !ring.live) ringGroup(ring.group, waiting(ring.people), ring.video, sender);
}

const ANSWERS: Partial<Record<CallSignal['type'], RingAnswer>> = { ringing: 'ringing', answer: 'joined', reject: 'declined', busy: 'busy' };

/** What someone who is being called said. */
export function noteGroupSignal({ callId, from, type, group }: CallSignal): void {
  const answer = ANSWERS[type];
  if (!group || !answer || ring?.callId !== callId || !ring.people[from] || ring.people[from] === 'joined') return;
  // Another of their devices may still be ringing.
  if (answer === 'ringing' && ring.people[from] !== 'calling') return;
  set({ ...ring, people: { ...ring.people, [from]: answer } });
}

/** The caller left. With nobody in the call, the phones stop ringing. */
export function leaveGroupRing(room: string): void {
  if (ring?.group.room !== room) return;
  const { group, callId, video, people, live: ringing } = ring;
  clearTimeout(timer);
  set(undefined);
  if (!ringing || Object.values(people).includes('joined')) return;
  for (const to of waiting(people)) void sender?.(to, 'end', callId, video, group).catch(() => false);
}
