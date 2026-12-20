import { t } from '@/lib/i18n';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { RoomEvent, Track, type Participant, type Room } from 'livekit-client';
import { linkQualityOf } from '@/lib/calls/linkQuality';
import { hasHostRole } from '@/lib/meetings/api';

const mediaEvents = [
  RoomEvent.ConnectionStateChanged, RoomEvent.Reconnected,
  RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.ParticipantNameChanged, RoomEvent.ParticipantMetadataChanged,
  RoomEvent.ActiveSpeakersChanged, RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished,
  RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed,
  RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.TrackStreamStateChanged,
  RoomEvent.AudioPlaybackStatusChanged, RoomEvent.VideoPlaybackStatusChanged, RoomEvent.ConnectionQualityChanged,
] as const;

function participantMedia(person: Participant) {
  const camera = person.getTrackPublication(Track.Source.Camera)?.videoTrack;
  const screenPublication = person.getTrackPublication(Track.Source.ScreenShare);
  const screen = screenPublication?.isMuted ? undefined : screenPublication?.videoTrack;
  const identity = person.identity;
  const shortIdentity = identity.length > 24 ? `${identity.slice(0, 10)}…${identity.slice(-4)}` : identity;
  const name = person.name?.trim() || (person.isLocal ? t('You') : shortIdentity || t('Guest'));
  return {
    identity, name, isHost: hasHostRole(person.metadata), isLocal: person.isLocal, speaking: person.isSpeaking,
    micEnabled: person.isMicrophoneEnabled, cameraEnabled: person.isCameraEnabled,
    sharing: person.isScreenShareEnabled,
    camera: person.isCameraEnabled ? camera : undefined,
    cameraPaused: camera?.streamState === Track.StreamState.Paused,
    screen, screenPaused: !!screenPublication?.isMuted || screen?.streamState === Track.StreamState.Paused,
    quality: linkQualityOf(person.connectionQuality),
  };
}

export type MeetingParticipant = ReturnType<typeof participantMedia>;

function readRoom(room: Room) {
  const remotes = Array.from(room.remoteParticipants.values());
  return {
    connection: room.state, canPlayAudio: room.canPlaybackAudio, canPlayVideo: room.canPlaybackVideo,
    local: participantMedia(room.localParticipant),
    remotes: remotes.map(participantMedia),
    speakers: room.activeSpeakers.map(person => person.identity),
    audio: remotes.flatMap(person => Array.from(person.audioTrackPublications.values()).flatMap(pub =>
      pub.audioTrack && !pub.isMuted ? [{ sid: pub.trackSid, identity: person.identity, track: pub.audioTrack }] : [],
    )),
  };
}

/** LiveKit's active speakers are ranked by audio level; only consider people in this view. */
export function loudestSpeaker(people: MeetingParticipant[], speakers: string[]) {
  for (const id of speakers) {
    const person = people.find(participant => participant.identity === id && participant.micEnabled);
    if (person) return person;
  }
}

/** Keep the stage steady through pauses and short interjections in a group discussion. */
export function useMeetingSpeaker(remotes: MeetingParticipant[], speakers: string[]) {
  const current = loudestSpeaker(remotes, speakers)?.identity;
  const [last, setLast] = useState(current);
  useEffect(() => {
    if (!current || current === last) return;
    const timer = window.setTimeout(() => setLast(current), 700);
    return () => window.clearTimeout(timer);
  }, [current, last]);

  return remotes.find(person => person.identity === last)
    ?? remotes.find(person => person.cameraEnabled)
    ?? remotes[0];
}

function createMediaStore(room: Room) {
  let snapshot = readRoom(room);
  return {
    getSnapshot: () => snapshot,
    subscribe(notify: () => void) {
      let active = true;
      let queued = false;
      const refresh = () => {
        snapshot = readRoom(room);
        notify();
      };
      // LiveKit emits unsubscribe before replacing the publication's track.
      // Read after the event batch so React sees the final set of attachments.
      const changed = () => {
        if (queued) return;
        queued = true;
        queueMicrotask(() => {
          queued = false;
          if (active) refresh();
        });
      };
      for (const event of mediaEvents) room.on(event, changed);
      refresh();
      return () => {
        active = false;
        for (const event of mediaEvents) room.off(event, changed);
      };
    },
  };
}

export function useMeetingMedia(room: Room) {
  const store = useMemo(() => createMediaStore(room), [room]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

const NO_ROOM = { subscribe: () => () => undefined, getSnapshot: () => undefined };

/** The same, for a place that is not always in a room. */
export function useRoomMedia(room: Room | null) {
  const store = useMemo(() => (room ? createMediaStore(room) : NO_ROOM), [room]);
  return useSyncExternalStore<ReturnType<typeof readRoom> | undefined>(store.subscribe, store.getSnapshot, store.getSnapshot);
}
