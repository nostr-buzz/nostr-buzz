/**
 * Outgoing calls use encrypted room invitations of kind 23314. Incoming legacy SDP offers (kind 1447)
 * and their replies (kind 24837) use the same call screen. See NIP.md.
 */
import { ROOM_CALL_KIND, ROOM_RING_SECONDS, deriveCallKeys, type RoomInvite, type RoomPhase } from './roomKeys';
import { createRumor } from '@/lib/dm/nip17';
import type { Rumor } from '@/lib/dm/types';
import { bytesToHex } from '@noble/hashes/utils.js';

export const CALL_OFFER_KIND = 1447;
export const CALL_SIGNAL_KIND = 24837;
export const EPHEMERAL_WRAP_KIND = 21059;

/** Ring window for legacy SDP offers. */
export const RING_SECONDS = 60;

const CALL_ID = /^[A-Za-z0-9-]{8,64}$/;
const MAX_SDP = 30_000;

/**
 * - `ringing`: the callee's device is ringing
 * - `answer` / `reject` / `busy`: the callee's decision
 * - `hangup`: either side ended (or the caller gave up)
 * - `restart` / `restart-answer`: a fresh connection description after the network changed
 */
export type CallSignalType = 'ringing' | 'answer' | 'reject' | 'hangup' | 'busy' | 'restart' | 'restart-answer' | 'hold' | 'resume';
const SIGNAL_TYPES: readonly string[] = ['ringing', 'answer', 'reject', 'hangup', 'busy', 'restart', 'restart-answer'];

export type { RoomInvite, RoomPhase } from './roomKeys';

/** A call for more than two, in a meeting. */
export interface GroupCall {
  /** The meeting's slug. Only those who are called are told, so nobody else can find the room. */
  room: string;
  /** The group that is called, if it is one. Otherwise the caller picked the people. */
  chat?: string;
  /** The id of a call for two that goes on in this room. Its other person moves there without ringing. */
  moves?: string;
}

export interface CallOffer {
  roomCall?: RoomInvite;
  group?: GroupCall;
  /** Its name, as this device knows it. */
  groupName?: string;
  callId: string;
  from: string;
  video: boolean;
  sdp: string;
  /** Unix seconds the caller started ringing. */
  createdAt: number;
  /** Not someone the user follows or chats with. */
  stranger?: boolean;
}

export interface CallSignal {
  roomCall?: boolean;
  group?: GroupCall;
  /** Counterpart of an authenticated room signal sent to another device on the same account. */
  peer?: string;
  callId: string;
  from: string;
  type: CallSignalType;
  /** Present on `answer`, `restart` and `restart-answer`. */
  sdp?: string;
}

const tagValue = (rumor: Pick<Rumor, 'tags'>, name: string) => rumor.tags.find(([n]) => n === name)?.[1];

export function isCallOffer(rumor: Pick<Rumor, 'kind'>): boolean {
  return rumor.kind === CALL_OFFER_KIND;
}

export const callIdOf = (rumor: Pick<Rumor, 'tags'>): string => tagValue(rumor, 'call-id') ?? '';

/** True for video calls. */
export function isVideoCall(rumor: Pick<Rumor, 'tags'>): boolean {
  return tagValue(rumor, 'call-type') === 'video';
}

export function callOfferTags(callId: string, video: boolean): string[][] {
  return [
    ['call-id', callId],
    ['call-type', video ? 'video' : 'audio'],
    ['alt', `${video ? 'Video' : 'Voice'} call`],
  ];
}

export function callSignalTags(to: string, callId: string, type: CallSignalType): string[][] {
  return [
    ['p', to],
    ['call-id', callId],
    ['type', type],
    ['alt', 'Call signal'],
  ];
}

export function parseCallOffer(rumor: Rumor): CallOffer | undefined {
  if (rumor.kind !== CALL_OFFER_KIND) return undefined;
  const callId = tagValue(rumor, 'call-id') ?? '';
  if (!CALL_ID.test(callId) || !rumor.content || rumor.content.length > MAX_SDP) return undefined;
  return { callId, from: rumor.pubkey, video: isVideoCall(rumor), sdp: rumor.content, createdAt: rumor.created_at };
}

export function parseCallSignal(rumor: Rumor): CallSignal | undefined {
  if (rumor.kind !== CALL_SIGNAL_KIND) return undefined;
  const callId = tagValue(rumor, 'call-id') ?? '';
  const type = tagValue(rumor, 'type') ?? '';
  if (!CALL_ID.test(callId) || !SIGNAL_TYPES.includes(type) || rumor.content.length > MAX_SDP) return undefined;
  return { callId, from: rumor.pubkey, type: type as CallSignalType, sdp: rumor.content || undefined };
}

const HEX_KEY = /^[a-f0-9]{64}$/;
const roomCallSignals = { ringing: 'ringing', answer: 'answer', decline: 'reject', end: 'hangup', busy: 'busy', hold: 'hold', resume: 'resume' } as const;

export function roomCallTags(peer: string, callId: string, invite?: RoomInvite, video = false, group?: GroupCall): string[][] {
  const tags = [['p', peer], ['call', callId]];
  if (group) tags.push(['room', group.room], ...(group.chat ? [['group', group.chat]] : []), ...(group.moves ? [['moves', group.moves]] : []));
  if (invite) tags.push(['secret', invite.secret], ['broker', invite.broker]);
  if (video) tags.push(['call-type', 'video']);
  return tags;
}

const GROUP_ROOM = /^call-[a-f0-9]{24}$/;

/** A room for a group call, with a name nobody can guess. */
export const mintGroupRoom = (): string => 'call-' + bytesToHex(crypto.getRandomValues(new Uint8Array(12)));
export const isGroupRoom = (slug: string): boolean => GROUP_ROOM.test(slug);

/** What a call for more than two says about itself: undefined for a call between two people, null when the tags make no sense. */
function groupOf(rumor: Rumor): GroupCall | undefined | null {
  const chat = tagValue(rumor, 'group');
  const room = tagValue(rumor, 'room');
  const moves = tagValue(rumor, 'moves');
  if (chat === undefined && room === undefined && moves === undefined) return undefined;
  if (!room || !GROUP_ROOM.test(room) || [chat, moves].some((id) => id !== undefined && !HEX_KEY.test(id))) return null;
  return { room, ...(chat && { chat }), ...(moves && { moves }) };
}

/** A single addressed peer, including authenticated copies sent to our other devices. */
export function roomCallPeer(rumor: Rumor, me: string): string | undefined {
  const targets = rumor.tags.filter(([name]) => name === 'p');
  if (targets.length !== 1) return;
  const to = targets[0][1];
  if (!HEX_KEY.test(to) || to === rumor.pubkey) return;
  if (rumor.pubkey === me) return to;
  if (to === me) return rumor.pubkey;
}

export function parseRoomCall(rumor: Rumor, me: string): Exclude<CallEvent, { kind: 'quiet-offer' }> | undefined {
  if (rumor.kind !== ROOM_CALL_KIND) return;
  const peer = roomCallPeer(rumor, me);
  const callId = tagValue(rumor, 'call') ?? '';
  if (!peer || !HEX_KEY.test(callId)) return;
  const from = rumor.pubkey;
  const group = groupOf(rumor);
  if (group === null) return;
  if (group && rumor.content === 'offer') {
    return { kind: 'offer', offer: { from, callId, createdAt: rumor.created_at, sdp: '', video: isVideoCall(rumor), group } };
  }
  if (rumor.content === 'offer') {
    const secret = tagValue(rumor, 'secret') ?? '';
    const broker = tagValue(rumor, 'broker') ?? '';
    if (!HEX_KEY.test(secret) || !broker || broker.length > 512) return;
    try {
      const url = new URL(broker);
      if (url.protocol !== 'https:' || url.username || url.password || deriveCallKeys(secret).callId !== callId) return;
      return { kind: 'offer', offer: { from, callId, createdAt: rumor.created_at, sdp: '', video: isVideoCall(rumor),
        roomCall: { secret, broker: url.origin } } };
    } catch { return; }
  }
  if (!Object.hasOwn(roomCallSignals, rumor.content)) return;
  const type = roomCallSignals[rumor.content as Exclude<RoomPhase, 'offer'>];
  return { kind: 'signal', signal: { from, peer, callId, type, roomCall: true, ...(group && { group }) } };
}

export function freshRoomCall(rumor: Rumor, now: number): boolean {
  return rumor.created_at <= now + 60 && now - rumor.created_at < ROOM_RING_SECONDS;
}

/** A deterministic kind-1447 record shared by the live, push and history transports. Empty SDP cannot start a call. */
export function roomCallHistory(offer: CallOffer, recipient: string, expiration?: number): Rumor {
  const tags = [['p', recipient], ...callOfferTags(offer.callId, offer.video)];
  if (expiration) tags.push(['expiration', String(expiration)]);
  return createRumor({ pubkey: offer.from, created_at: offer.createdAt, kind: CALL_OFFER_KIND, tags, content: '' });
}

/* ---------------------------------- bus ----------------------------------- */

/** What the messaging engine hands to the call screen. */
export type CallEvent =
  | { kind: 'offer'; offer: CallOffer }
  /** A live call that must not ring (from a stranger or a muted chat). Calling back answers it. */
  | { kind: 'quiet-offer'; offer: CallOffer }
  | { kind: 'signal'; signal: CallSignal };

const listeners = new Set<(event: CallEvent) => void>();

export function emitCallEvent(event: CallEvent): void {
  for (const listener of listeners) listener(event);
}

export function onCallEvent(listener: (event: CallEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
