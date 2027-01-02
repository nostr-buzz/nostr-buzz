import type { Ringer } from '@/lib/calls/groupCall';
import type { GroupCall } from '@/lib/calls/protocol';
import type { RoomInvite, RoomPhase } from '@/lib/calls/roomKeys';
import { saveCallResult } from '@/lib/push/store';

type SendRoomSignal = (to: string, callId: string, phase: RoomPhase, invite?: RoomInvite, video?: boolean, group?: GroupCall) => Promise<boolean>;

/** Rings through the account's own messages, and keeps how each call to a person went. */
export const groupRinger = (send: SendRoomSignal, me: string): Ringer => ({
  send: (to, phase, callId, video, group) => send(to, callId, phase, undefined, video, group),
  note: (callId, answer) => void saveCallResult(me, callId, { end: answer === 'joined' ? 'answered' : answer === 'declined' || answer === 'busy' ? answer : 'unanswered' }),
});
