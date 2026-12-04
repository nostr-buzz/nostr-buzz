import { t } from '@/lib/i18n';
import { useMemo, useSyncExternalStore } from 'react';
import { RoomEvent, Track, type Participant, type Room } from 'livekit-client';
import { hasHostRole } from '@/lib/meetings/api';

const mediaEvents = [
  RoomEvent.ConnectionStateChanged, RoomEvent.Reconnected,
  RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.ParticipantNameChanged, RoomEvent.ParticipantMetadataChanged,
  RoomEvent.ActiveSpeakersChanged, RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished,
  RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed,
  RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.TrackStreamStateChanged,
  RoomEvent.AudioPlaybackStatusChanged, RoomEvent.VideoPlaybackStatusChanged,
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
  };
}

export type MeetingParticipant = ReturnType<typeof participantMedia>;

function readRoom(room: Room) {
  const remotes = Array.from(room.remoteParticipants.values());
  return {
    connection: room.state, canPlayAudio: room.canPlaybackAudio, canPlayVideo: room.canPlaybackVideo,
    local: participantMedia(room.localParticipant),
    remotes: remotes.map(participantMedia),
    audio: remotes.flatMap(person => Array.from(person.audioTrackPublications.values()).flatMap(pub =>
      pub.audioTrack && !pub.isMuted ? [{ sid: pub.trackSid, track: pub.audioTrack }] : [],
    )),
  };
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
