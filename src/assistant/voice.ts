import { Room, RoomEvent, Track, AudioPresets, type RemoteParticipant } from 'assistant-livekit';
import { patientReconnect } from '@/lib/calls/reconnect';
import { voiceCapture } from '@/lib/calls/voiceCapture';
import { sourcesOf, type Grant, type Message, type Source } from './api';

export type VoiceState = 'Connecting' | 'Listening' | 'Thinking' | 'Speaking' | 'Reconnecting';
interface Callbacks {
  state(value: VoiceState): void;
  transcript(id: string, role: Message['role'], text: string): void;
  sources(value: Source[]): void;
  level(value: number): void;
  end(message: string): void;
  blocked(value: boolean): void;
  muted(value: boolean): void;
}
export async function connectVoice(grant: Grant, signal: AbortSignal, callbacks: Callbacks) {
  const room = new Room({
    reconnectPolicy: patientReconnect,
    audioCaptureDefaults: voiceCapture,
    publishDefaults: { audioPreset: AudioPresets.speech, dtx: true },
    disconnectOnPageLeave: true,
  });
  const agent = (identity: string) =>
    identity === grant.agentIdentity && room.remoteParticipants.get(identity)?.isAgent === true;
  const connectedAgent = () =>
    agent(grant.agentIdentity) ? room.remoteParticipants.get(grant.agentIdentity) : undefined;
  let phase: VoiceState = 'Connecting';
  let stopped = false;
  let initTimer: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let levels: ReturnType<typeof setInterval> | undefined;
  const elements = new Set<HTMLMediaElement>();
  const update = (state: VoiceState) => {
    if (!stopped) {
      phase = state;
      callbacks.state(state);
    }
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    signal.removeEventListener('abort', stop);
    clearInterval(levels);
    clearTimeout(initTimer);
    clearTimeout(expiry);
    for (const element of elements) {
      element.pause();
      element.srcObject = null;
      element.remove();
    }
    elements.clear();
    for (const pub of room.localParticipant.trackPublications.values()) pub.track?.stop();
    void room.disconnect().catch(() => undefined);
  };
  const finish = (message: string) => {
    if (!stopped) {
      stop();
      callbacks.end(message);
    }
  };
  const sync = () => {
    const current = connectedAgent();
    const value = current?.attributes['lk.agent.state'];
    if (value && ['listening', 'thinking', 'speaking'].includes(value)) {
      clearTimeout(initTimer);
      update(value === 'thinking' ? 'Thinking' : value === 'speaking' ? 'Speaking' : 'Listening');
    } else update('Connecting');
  };
  const restrict = (person: RemoteParticipant) => {
    for (const publication of person.trackPublications.values()) {
      publication.setSubscribed(agent(person.identity) && publication.source === Track.Source.Microphone);
    }
  };
  room.on(RoomEvent.TrackPublished, (_pub, participant) => restrict(participant));
  room
    .on(RoomEvent.TrackSubscribed, (track, _publication, person) => {
      if (!agent(person.identity) || track.kind !== Track.Kind.Audio || stopped) return;
      const element = track.attach();
      document.body.append(element);
      elements.add(element);
      void element.play().catch(() => {
        if (!stopped) callbacks.blocked(true);
      });
    })
    .on(RoomEvent.TrackUnsubscribed, (track) => {
      for (const el of track.detach()) {
        elements.delete(el);
        el.remove();
      }
    })
    .on(RoomEvent.AudioPlaybackStatusChanged, () => {
      if (!stopped) callbacks.blocked(!room.canPlaybackAudio);
    })
    .on(RoomEvent.ParticipantConnected, (person) => {
      restrict(person);
      sync();
    })
    .on(RoomEvent.ParticipantDisconnected, (person) => {
      if (person.identity === grant.agentIdentity && person.isAgent)
        finish('Voice ended. You can continue in text.');
    })
    .on(RoomEvent.TrackMuted, (pub, person) => {
      if (!stopped && person.isLocal && pub.source === Track.Source.Microphone) callbacks.muted(true);
    })
    .on(RoomEvent.TrackUnmuted, (pub, person) => {
      if (!stopped && person.isLocal && pub.source === Track.Source.Microphone) callbacks.muted(false);
    })
    .on(RoomEvent.ParticipantAttributesChanged, sync)
    .on(RoomEvent.Reconnecting, () => update('Reconnecting'))
    .on(RoomEvent.SignalReconnecting, () => update('Reconnecting'))
    .on(RoomEvent.Reconnected, sync)
    .on(RoomEvent.Disconnected, () => finish('Voice disconnected. You can continue in text.'));
  room.registerTextStreamHandler('lk.transcription', async (reader, sender) => {
    const local = sender.identity === room.localParticipant.identity;
    if (!local && !agent(sender.identity)) return;
    const id = reader.info.attributes?.['lk.segment_id'] ?? reader.info.id;
    let text = '';
    try {
      for await (const chunk of reader.withAbortSignal(signal)) {
        text += chunk;
        if (stopped || text.length > 16000) break;
        callbacks.transcript(id, local ? 'user' : 'assistant', text);
      }
    } catch {
      /* The session was stopped mid-utterance. */
    }
  });
  room.registerTextStreamHandler('nostr-ai.sources', async (reader, sender) => {
    if (!agent(sender.identity)) return;
    let data = '';
    try {
      for await (const chunk of reader.withAbortSignal(signal)) {
        data += chunk;
        if (data.length > 24000 || stopped) return;
      }
      if (!stopped) callbacks.sources(sourcesOf(JSON.parse(data).sources));
    } catch {
      /* A lost reference list must not interrupt audio. */
    }
  });
  signal.throwIfAborted();
  signal.addEventListener('abort', stop, { once: true });
  try {
    await room.connect(grant.url, grant.token, { autoSubscribe: false });
    signal.throwIfAborted();
    if (room.localParticipant.identity !== grant.participantIdentity)
      throw new Error('Voice participant mismatch');
    for (const person of room.remoteParticipants.values()) restrict(person);
    initTimer = setTimeout(() => finish('The voice assistant did not connect. You can continue in text.'), 30_000);
    sync();
    await room.localParticipant.setMicrophoneEnabled(true);
    if (signal.aborted) {
      for (const pub of room.localParticipant.trackPublications.values()) pub.track?.stop();
      signal.throwIfAborted();
    }
    levels = setInterval(
      () =>
        callbacks.level(
          phase === 'Speaking' ? (connectedAgent()?.audioLevel ?? 0) : room.localParticipant.audioLevel,
        ),
      120,
    );
    // The server enforces session lifetime; stop local capture at that boundary as well.
    return {
      stop,
      mute: async (value: boolean) => {
        await room.localParticipant.setMicrophoneEnabled(!value);
        if (!stopped) callbacks.muted(!room.localParticipant.isMicrophoneEnabled);
      },
      listen: () => room.startAudio(),
      expireAt: (timestamp: number) => {
        expiry = setTimeout(
          () => finish('Session expired. Start a new conversation to continue.'),
          Math.max(1, timestamp - Date.now()),
        );
      },
    };
  } catch (error) {
    stop();
    throw error;
  }
}
