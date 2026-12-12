import type { Participant, Room } from 'livekit-client';
import { useSyncExternalStore } from 'react';

import { iceServers, mediaRelay } from '@/lib/calls/ice';
import { patientReconnect } from '@/lib/calls/reconnect';
import { voiceCapture } from '@/lib/calls/voiceCapture';
import { t } from '@/lib/i18n';
import {
  audioRoleOf, endMeeting, joinMeeting, type MeetingAuthor, meetingError, moderateMeeting, temporaryMeetingIdentity,
} from '@/lib/meetings/api';

/**
 * The audio room this device is in, kept outside any page so it plays on while the person
 * looks at other pages. LiveKit loads only when someone joins.
 */

export interface RoomPerson {
  identity: string;
  /** The name they joined with: their own words, shown only as text. */
  name: string;
  /** The account that signed their join, as the meeting service vouches. */
  pubkey?: string;
  host: boolean;
  speaker: boolean;
  speaking: boolean;
  micOn: boolean;
  hand: boolean;
  isLocal: boolean;
}

export interface AudioRoomState {
  slug?: string;
  title: string;
  phase: 'idle' | 'joining' | 'live' | 'ended';
  /** Why the room is over for this person, when it is. */
  message?: string;
  /** Host first, then speakers, then listeners with raised hands, then the rest. */
  people: RoomPerson[];
  me?: RoomPerson;
  /** The browser holds the sound back until a tap. */
  muted: boolean;
  reconnecting: boolean;
}

const IDLE: AudioRoomState = {
  phase: 'idle', slug: undefined, title: '', message: undefined, people: [], me: undefined, muted: false, reconnecting: false,
};
let state = IDLE;
const listeners = new Set<() => void>();

function update(next: Partial<AudioRoomState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function ended(message: string) {
  update({ phase: 'ended', message, people: [], me: undefined, muted: false, reconnecting: false });
}

export function subscribeAudioRoom(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getAudioRoom = () => state;

export function useAudioRoom(): AudioRoomState {
  return useSyncExternalStore(subscribeAudioRoom, getAudioRoom, getAudioRoom);
}

interface Session {
  room: Room;
  slug: string;
  /** Listeners with a raised hand, by identity. */
  hands: Set<string>;
  handUp: boolean;
  /** The host's account, for removing people and ending the room. */
  owner?: MeetingAuthor;
  /** The host's session key: moves people on and off the stage without asking the signer each time. */
  observer?: MeetingAuthor;
  sounds: HTMLElement;
  controller: AbortController;
}

let session: Session | undefined;
let joining: AbortController | undefined;
const HAND_TOPIC = 'hand';

function person(participant: Participant, current: Session): RoomPerson {
  const role = audioRoleOf(participant.metadata);
  return {
    identity: participant.identity,
    name: participant.name?.trim() || t('Guest'),
    pubkey: role.pubkey,
    host: role.host,
    speaker: role.speaker,
    speaking: participant.isSpeaking,
    micOn: participant.isMicrophoneEnabled,
    hand: !role.speaker && (participant.isLocal ? current.handUp : current.hands.has(participant.identity)),
    isLocal: participant.isLocal,
  };
}

const rank = (item: RoomPerson) => item.host ? 0 : item.speaker ? 1 : item.hand ? 2 : 3;

function read(current: Session) {
  if (session !== current) return;
  const { room } = current;
  const people = [room.localParticipant, ...room.remoteParticipants.values()]
    .map((participant) => person(participant, current))
    .sort((a, b) => rank(a) - rank(b));
  update({ people, me: people.find((item) => item.isLocal), muted: !room.canPlaybackAudio });
}

function close(current: Session) {
  current.controller.abort();
  current.sounds.remove();
  if (session === current) session = undefined;
}

function sendHand(current: Session, up: boolean) {
  const data = new TextEncoder().encode(JSON.stringify({ up }));
  void current.room.localParticipant.publishData(data, { reliable: true, topic: HAND_TOPIC }).catch(() => undefined);
}

/**
 * Join a room: the host with their account (and a session key for moving people on stage),
 * anyone else signed in so the room shows who they are, or as an anonymous guest.
 */
export async function joinAudioRoom(options: { slug: string; title: string; name: string; author?: MeetingAuthor; host: boolean; noiseRemoval?: boolean }) {
  if (session?.slug === options.slug && state.phase === 'live') return;
  leaveAudioRoom();
  const controller = new AbortController();
  joining = controller;
  update({ ...IDLE, slug: options.slug, title: options.title, phase: 'joining' });
  const observer = options.host ? temporaryMeetingIdentity() : undefined;
  let room: Room | undefined;
  void iceServers();
  try {
    const grant = await joinMeeting(options.slug, options.name, '', controller.signal, options.author, observer?.pubkey);
    if ('waiting' in grant) throw new Error(t('This room asks to wait for the host.'));
    const [{ DisconnectReason, Room: LiveRoom, RoomEvent, Track }, { filterRoomMicrophone }] = await Promise.all([
      import('livekit-client'), import('@/lib/calls/noiseFilter'),
    ]);
    controller.signal.throwIfAborted();
    room = new LiveRoom({
      adaptiveStream: false, dynacast: false,
      reconnectPolicy: patientReconnect, audioCaptureDefaults: voiceCapture,
    });
    // On stage, only the speaker's voice: no keyboard, fan or street behind it.
    filterRoomMicrophone(room, () => !!options.noiseRemoval);
    const sounds = document.createElement('div');
    sounds.hidden = true;
    document.body.append(sounds);
    const current: Session = {
      room, slug: options.slug, hands: new Set(), handUp: false, sounds, controller,
      owner: options.host ? options.author : undefined, observer,
    };
    session = current;
    let queued = false;
    // LiveKit sends events in bursts: read the room once after each.
    const changed = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        read(current);
      });
    };
    const reconnecting = () => {
      if (session === current && !state.reconnecting) update({ reconnecting: true });
    };
    room
      .on(RoomEvent.Reconnecting, reconnecting)
      .on(RoomEvent.SignalReconnecting, reconnecting)
      .on(RoomEvent.Reconnected, () => {
        if (session !== current) return;
        update({ reconnecting: false });
        // A hand may have been raised or lowered while the data channel was down.
        sendHand(current, current.handUp);
        changed();
      })
      .on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind === Track.Kind.Audio) sounds.append(track.attach());
        changed();
      })
      .on(RoomEvent.TrackUnsubscribed, (track) => {
        for (const element of track.detach()) element.remove();
        changed();
      })
      .on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
        if (topic !== HAND_TOPIC || !participant) return;
        try {
          const value: unknown = JSON.parse(new TextDecoder().decode(payload));
          const up = !!value && typeof value === 'object' && (value as { up?: unknown }).up === true;
          if (up) current.hands.add(participant.identity);
          else current.hands.delete(participant.identity);
          changed();
        } catch {
          // Not a hand.
        }
      })
      // Someone new does not know whose hand is up: say it again.
      .on(RoomEvent.ParticipantConnected, () => {
        if (current.handUp) sendHand(current, true);
        changed();
      })
      .on(RoomEvent.ParticipantDisconnected, (participant) => {
        current.hands.delete(participant.identity);
        changed();
      })
      .on(RoomEvent.ParticipantMetadataChanged, (_previous, participant) => {
        // Invited on stage: the hand comes down.
        if (participant.isLocal && current.handUp && audioRoleOf(participant.metadata).speaker) {
          current.handUp = false;
          sendHand(current, false);
        }
        changed();
      })
      .on(RoomEvent.Disconnected, (reason) => {
        if (session !== current) return;
        close(current);
        const message = reason === DisconnectReason.ROOM_DELETED ? t('The host ended this room.')
          : reason === DisconnectReason.PARTICIPANT_REMOVED ? t('The host removed you from this room.')
          : t('You were disconnected. You can join again.');
        ended(message);
      });
    for (const event of [RoomEvent.ActiveSpeakersChanged, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.AudioPlaybackStatusChanged,
      RoomEvent.ParticipantNameChanged] as const) room.on(event, changed);
    // TURN over TLS on 443 as one more way in, for networks that close the media server's own ports.
    const relay = await mediaRelay(grant.url);
    controller.signal.throwIfAborted();
    await room.connect(grant.url, grant.token, relay && { rtcConfig: { iceServers: relay } });
    controller.signal.throwIfAborted();
    update({ phase: 'live' });
    read(current);
  } catch (error) {
    if (joining !== controller || controller.signal.aborted) return;
    if (session && session.room === room) close(session);
    void room?.disconnect();
    ended(meetingError(error));
  } finally {
    if (joining === controller) joining = undefined;
  }
}

export function leaveAudioRoom() {
  joining?.abort();
  joining = undefined;
  const current = session;
  if (current) {
    close(current);
    void current.room.disconnect();
  }
  update(IDLE);
}

/** Sound was held back by the browser: a tap lets it play. */
export async function playAudioRoom() {
  const current = session;
  if (!current) return;
  await current.room.startAudio();
  read(current);
}

export async function setMicrophone(on: boolean) {
  const current = session;
  if (!current) return;
  await current.room.localParticipant.setMicrophoneEnabled(on);
  read(current);
}

export function raiseHand(up: boolean) {
  const current = session;
  if (!current) return;
  current.handUp = up;
  sendHand(current, up);
  read(current);
}

/** Host: let someone speak, or send them back to listening. */
export async function setSpeaker(identity: string, speak: boolean) {
  const current = session;
  const signer = current?.observer ?? current?.owner;
  if (!current || !signer) throw new Error(t('Only the host can do this.'));
  await moderateMeeting(current.slug, { action: speak ? 'speak' : 'listen', identity }, signer, current.controller.signal);
  if (speak) current.hands.delete(identity);
  read(current);
}

/** Host: turn someone's microphone off. They can turn it on again. */
export async function muteSpeaker(identity: string) {
  const current = session;
  const signer = current?.observer ?? current?.owner;
  if (!current || !signer) throw new Error(t('Only the host can do this.'));
  await moderateMeeting(current.slug, { action: 'mute', identity }, signer, current.controller.signal);
}

/** Host: send someone out of the room. */
export async function removeFromRoom(identity: string) {
  const current = session;
  if (!current?.owner) throw new Error(t('Only the host can do this.'));
  await moderateMeeting(current.slug, { action: 'remove', identity }, current.owner, current.controller.signal);
}

/** Host: end the room for everyone. */
export async function endAudioRoom() {
  const current = session;
  if (!current?.owner) throw new Error(t('Only the host can do this.'));
  await endMeeting(current.slug, current.owner, AbortSignal.timeout(20_000));
  if (session === current) {
    close(current);
    void current.room.disconnect();
    ended(t('You ended this room.'));
  }
}
