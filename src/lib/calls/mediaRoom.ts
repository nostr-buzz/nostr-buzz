import { serverNow, syncServerClock } from '@/lib/serverTime';
import { bytesToHex } from '@noble/hashes/utils.js';
import {
  ConnectionState, Encryption_Type, ExternalE2EEKeyProvider, LocalAudioTrack, LocalVideoTrack, ParticipantEvent, Room, RoomEvent, Track, TrackEvent, VideoPreset, VideoPresets,
  VideoQuality, createLocalScreenTracks, createLocalTracks, createLocalVideoTrack, isE2EESupported, ScreenSharePresets,
  type LocalTrack, type RemoteParticipant, type TrackPublishOptions,
} from 'livekit-client';
import EncryptionWorker from 'livekit-client/e2ee-worker?worker';
import { finalizeEvent } from 'nostr-tools';
import { applyVideoEffects, warmVideoEffects } from './effects/attach';
import { iceServers, mediaRelay } from './ice';
import { linkQualityOf, weakLink, type LinkQuality } from './linkQuality';
import { filterMicrophone, warmNoiseFilter } from './noiseFilter';
import { patientReconnect } from './reconnect';
import { deriveCallKeys, type RoomInvite } from './roomKeys';
import { NO_VIDEO_EFFECTS, type VideoEffects } from './videoEffects';
import { earAtStart } from './soundRoute';
import { voiceCapture } from './voiceCapture';

export { isE2EESupported };

export type { LinkQuality };

export interface PeerState {
  /** Their microphone is off. */
  muted: boolean;
  /** Their camera is on, but the server holds its picture back until the network can carry it. */
  videoPaused: boolean;
  speaking: boolean;
}

export interface MediaRoomCallbacks {
  onLocal(stream: MediaStream | null): void;
  onMicrophoneMuted?(muted: boolean): void;
  onRemote(stream: MediaStream | null): void;
  onRemoteScreen(stream: MediaStream | null): void;
  onSharing(sharing: boolean): void;
  onConnected(): void;
  onReconnecting(): void;
  onEnded(): void;
  /** The other person isn't in the call any more, while this device still is. They may come back. */
  onPeerGone?(gone: boolean): void;
  /** This device's (`local`) and the other person's (`remote`) connection, once measured. */
  onQuality?(quality: { local?: LinkQuality; remote?: LinkQuality }): void;
  onPeerState?(state: PeerState): void;
}

/** How sharp the other person's camera needs to be: full screen, a window of its own, or a small tile. */
export type RemoteVideoSize = 'large' | 'medium' | 'small';
export type InputKind = 'audioinput' | 'videoinput';

export interface MediaRoomOptions {
  /** Video at 360p both ways and the lighter voice stream, for metered or slow connections. */
  dataSaver?: boolean;
  /** Take background noise out of the microphone (RNNoise on this device). */
  noiseFilter?: boolean;
  /** Blur, touch up, look and face stickers on the camera, drawn before anything is sent. */
  videoEffects?: VideoEffects;
  /** A voice call: on a phone it begins at the ear, like any phone call. */
  atEar?: boolean;
}

type Facing = 'user' | 'environment';
// Three layers, so the picture keeps moving when the network can't carry HD instead of stopping:
// one that needs little more than the sound, one for ordinary mobile data, and HD on top.
// The server sends each person the best one their connection carries, and moves between them as it changes.
const cameraLayers = [new VideoPreset(320, 180, 120_000, 15), new VideoPreset(640, 360, 400_000, 24)];
// Full-band voice while both connections are fine. On a weak one, a lighter stream leaves room
// for the sound to arrive whole: Opus at 24 kbps still carries clear, natural speech.
const AUDIO_BITRATE = 48_000;
const WEAK_AUDIO_BITRATE = 24_000;
/** Avoid switching back to HD on the first good report while a mobile link is fluctuating. */
const CAMERA_RECOVERY_MS = 12_000;
/**
 * The sharpest picture to ask for while a connection is weak. A poor one still carries 360p well:
 * the server already steps down on its own when even that doesn't fit, so only a lost link drops
 * to the smallest layer. (Asking for less also lets the sender stop encoding the larger ones.)
 */
const weakCameraCap = (local?: LinkQuality, remote?: LinkQuality) =>
  local === 'lost' || remote === 'lost' ? VideoQuality.LOW : VideoQuality.MEDIUM;
const lower = (a: VideoQuality, b: VideoQuality) => (a < b ? a : b);
const videoQuality: Record<RemoteVideoSize, VideoQuality> = { large: VideoQuality.HIGH, medium: VideoQuality.MEDIUM, small: VideoQuality.LOW };
const cameraResolution = (dataSaver: boolean) => (dataSaver ? VideoPresets.h360 : VideoPresets.h720).resolution;

export interface MediaRoomHandle {
  setMuted(muted: boolean): Promise<void>;
  setCamera(enabled: boolean): Promise<void>;
  setScreenShare(enabled: boolean): Promise<void>;
  setRemoteVideoVisible(visible: boolean): void;
  /** Ask only for the sharpness the picture is shown at, so a small window leaves bandwidth to the sound. */
  setRemoteVideoSize(size: RemoteVideoSize): void;
  switchCamera(facing: Facing): Promise<void>;
  /** Move the microphone or camera to another device, mid-call. */
  setInput(kind: InputKind, deviceId: string): Promise<void>;
  setDataSaver(enabled: boolean): Promise<void>;
  setNoiseFilter(enabled: boolean): Promise<void>;
  /** On hold: microphone, camera and screen are let go of. Afterwards they come back as they were. */
  setHeld(held: boolean): Promise<void>;
  setVideoEffects(effects: VideoEffects): Promise<void>;
  /** The microphone or camera in use, as the device list names it. */
  inputDevice(kind: InputKind): string;
  close(): void;
}

function unavailable() {
  return new DOMException('End-to-end media encryption is unavailable in this browser.', 'NotSupportedError');
}

async function brokerGrant(broker: string, callId: string, roomKey: Uint8Array, signal: AbortSignal) {
  const origin = new URL(broker);
  if (origin.protocol !== 'https:' || origin.username || origin.password) throw new Error('Invalid call broker.');
  const url = new URL('/.well-known/concord/av/' + callId, origin).href;
  await syncServerClock();
  const event = finalizeEvent({
    kind: 27235, content: '', created_at: serverNow(),
    tags: [['u', url], ['method', 'GET'], ['nonce', bytesToHex(crypto.getRandomValues(new Uint8Array(32)))]],
  }, roomKey);
  const res = await fetch(url, {
    headers: { Authorization: 'Concord ' + btoa(JSON.stringify(event)) },
    signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
    credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
  });
  if (!res.ok) throw new Error('Call broker refused access (HTTP ' + res.status + ').', { cause: res.status });
  const data: unknown = await res.json();
  if (!data || typeof data !== 'object' ||
      !('token' in data) || typeof data.token !== 'string' || !data.token ||
      !('identity' in data) || typeof data.identity !== 'string' || !data.identity ||
      !('url' in data) || typeof data.url !== 'string') throw new Error('Invalid call broker response.');
  const sfu = new URL(data.url);
  if (sfu.protocol !== 'wss:' || sfu.username || sfu.password || sfu.hash) throw new Error('Invalid call server URL.');
  return { url: sfu.href, token: data.token, identity: data.identity };
}

type Grant = Awaited<ReturnType<typeof brokerGrant>>;
let early: { callId: string; at: number; grant: Promise<Grant | undefined> } | undefined;
/** The broker's passes last five minutes. */
const EARLY_GRANT_MS = 2 * 60_000;

/** Fetches the pass while the phone rings, so answering doesn't wait for it. */
export function prepareGrant(invite: RoomInvite): void {
  const { roomKey, mediaKey, callId } = deriveCallKeys(invite.secret);
  mediaKey.fill(0);
  const grant = brokerGrant(invite.broker, callId, roomKey, AbortSignal.timeout(8_000)).catch(() => undefined).finally(() => roomKey.fill(0));
  early = { callId, at: Date.now(), grant };
}

async function takeGrant(broker: string, callId: string, roomKey: Uint8Array, signal: AbortSignal): Promise<Grant> {
  const ready = early?.callId === callId && Date.now() - early.at < EARLY_GRANT_MS ? early.grant : undefined;
  early = undefined;
  return (ready && await untilAborted(ready, signal)) ?? brokerGrant(broker, callId, roomKey, signal);
}

// Native permission prompts and LiveKit's connect promise do not accept a caller's AbortSignal.
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

/** Open another microphone or camera in place of this one; a muted microphone moves when it comes back on. */
async function moveInput(track: LocalTrack, deviceId: string) {
  const before = track.getSourceTrackSettings().deviceId;
  try {
    if (await track.setDeviceId({ exact: deviceId })) return;
  } catch {
    // Taken back below.
  }
  // The old device is let go before the new one opens: take it back, so the call keeps its sound and picture.
  if (before) await track.setDeviceId({ exact: before }).catch(() => undefined);
  throw new DOMException('That device is unavailable.', 'NotFoundError');
}

function streamOutput(notify: (stream: MediaStream | null) => void) {
  let previous: MediaStreamTrack[] = [];
  return (tracks: MediaStreamTrack[]) => {
    if (tracks.length === previous.length && tracks.every((track, i) => track === previous[i])) return;
    previous = tracks;
    notify(tracks.length ? new MediaStream(tracks) : null);
  };
}

// Chromium's insertable streams do not expose a native transform property. LiveKit
// 2.19 sets lk_e2ee on the endpoint once it has transferred the streams to the worker.
function hasTransform(endpoint?: RTCRtpSender | RTCRtpReceiver) {
  return !!endpoint && (('transform' in endpoint && !!endpoint.transform) ||
    ('lk_e2ee' in endpoint && endpoint.lk_e2ee === true));
}

export async function joinMediaRoom(invite: RoomInvite, video: boolean, signal: AbortSignal,
  callbacks: MediaRoomCallbacks, options: MediaRoomOptions = {}): Promise<MediaRoomHandle> {
  signal.throwIfAborted();
  if (!isE2EESupported() || !globalThis.crypto?.subtle || typeof Worker === 'undefined') throw unavailable();
  // The person has already tapped Call or Answer. Open the microphone (and camera) now,
  // while the room is being joined, so their start-up time is not added on top of it.
  // Nothing is sent until the tracks are published below, encrypted.
  const ear = options.atEar ? await earAtStart() : undefined;
  signal.throwIfAborted();
  const capture = createLocalTracks({ audio: { ...voiceCapture, ...(ear && { deviceId: { ideal: ear } }) }, video: video && { facingMode: 'user' as const, resolution: cameraResolution(!!options.dataSaver) } });
  const releaseCapture = () => { void capture.then(tracks => { for (const track of tracks) track.stop(); }, () => undefined); };
  capture.catch(() => undefined);
  // The relay's credentials come with the access grant, not after it.
  void iceServers();
  if (options.noiseFilter) {
    void capture.then(tracks => {
      const mic = tracks.find(track => track.source === Track.Source.Microphone);
      if (mic && !signal.aborted) warmNoiseFilter(mic.mediaStreamTrack);
    }).catch(() => undefined);
  }
  if (video) warmVideoEffects(options.videoEffects);
  try {
    return await joinWithCapture(invite, signal, callbacks, capture, options);
  } catch (error) {
    releaseCapture();
    throw error;
  }
}

async function joinWithCapture(invite: RoomInvite, signal: AbortSignal, callbacks: MediaRoomCallbacks,
  capture: Promise<LocalTrack[]>, options: MediaRoomOptions): Promise<MediaRoomHandle> {
  const { roomKey, mediaKey, callId } = deriveCallKeys(invite.secret);
  const keyProvider = new ExternalE2EEKeyProvider({ keySize: 256 });
  let grant: Grant;
  try {
    grant = await takeGrant(invite.broker, callId, roomKey, signal);
    try {
      await untilAborted(keyProvider.setKey(mediaKey.slice().buffer), signal);
    } catch {
      signal.throwIfAborted();
      throw unavailable();
    }
  } finally {
    roomKey.fill(0);
    mediaKey.fill(0);
  }
  signal.throwIfAborted();
  let worker: Worker;
  try { worker = new EncryptionWorker(); } catch { throw unavailable(); }
  let room: Room;
  try {
    room = new Room({
      e2ee: { keyProvider, worker },
      // Native MediaStream consumers attach video outside LiveKit's viewport tracking.
      adaptiveStream: false, dynacast: true,
      reconnectPolicy: patientReconnect,
      publishDefaults: {
        degradationPreference: 'maintain-framerate',
        // Negotiate the normal ceiling. Firefox also applies this cap in SDP, so the
        // lighter rate must be a sender setting that can recover during the call.
        audioPreset: { maxBitrate: AUDIO_BITRATE, priority: 'high' },
      },
      // In 2.19 the single-PC path opens a transport before the signaling handshake.
      // Its engine still considers itself closed if that handshake is aborted.
      singlePeerConnection: false,
    });
  } catch (error) {
    worker.terminate();
    throw error;
  }

  const lifetime = new AbortController();
  const active = lifetime.signal;
  const local = streamOutput(callbacks.onLocal);
  const remote = streamOutput(callbacks.onRemote);
  const remoteScreen = streamOutput(callbacks.onRemoteScreen);
  const owned = new Set<LocalTrack>();
  const encryptedPeers = new WeakSet<RemoteParticipant>();
  let peerTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectNotice: ReturnType<typeof setTimeout> | undefined;
  let hadPeer = false;
  let verifiedRoom = false;
  let joined = false;
  let presence: 'waiting' | 'connected' | 'reconnecting' = 'waiting';
  let facing: Facing = 'user';
  let dataSaver = !!options.dataSaver;
  let noiseFilter = !!options.noiseFilter;
  let videoEffects = options.videoEffects ?? NO_VIDEO_EFFECTS;
  /** A camera picked by name; flipping between front and back goes back to choosing by side. */
  let cameraDevice: string | undefined;
  let micDevice: string | undefined;
  let camera: LocalTrack | undefined;
  let microphone: LocalTrack | undefined;
  let screen: LocalTrack | undefined;
  let remoteVideoVisible = true;
  let remoteVideoSize: RemoteVideoSize = 'large';
  /** While a connection is (or just was) weak: the most the other person's camera is asked for. */
  let cameraCap: VideoQuality | undefined;
  let cameraRecovery: ReturnType<typeof setTimeout> | undefined;
  let peerState: PeerState = { muted: false, videoPaused: false, speaking: false };
  const quality: { local?: LinkQuality; remote?: LinkQuality } = {};
  /** What was on when the call was put on hold. */
  let held: { muted: boolean; camera: boolean } | undefined;
  let work = Promise.resolve();

  function close(reason?: Error, ended = false) {
    if (active.aborted) return;
    lifetime.abort(reason);
    signal.removeEventListener('abort', abort);
    clearTimeout(peerTimer);
    clearTimeout(reconnectNotice);
    microphone?.off(TrackEvent.Muted, syncLocal).off(TrackEvent.Unmuted, syncLocal).off(TrackEvent.Restarted, syncLocal);
    clearTimeout(cameraRecovery);
    for (const track of owned) track.stop();
    owned.clear();
    worker.terminate();
    void room.disconnect(true).catch(() => undefined);
    local([]);
    remote([]);
    remoteScreen([]);
    callbacks.onSharing(false);
    if (ended && joined) callbacks.onEnded();
  }
  function abort() { close(signal.reason); }
  function fail(error: Error) { close(error, true); }
  // The other person's sound and picture stay put while the link recovers. Most drops
  // only touch signaling and the media never stops; clearing it would cut every one of
  // them into silence and restart playback after. Tracks that truly ended are replaced
  // once the room is back.
  function reconnecting() {
    if (active.aborted) return;
    clearTimeout(cameraRecovery);
    cameraRecovery = undefined;
    clearTimeout(peerTimer);
    peerTimer = undefined;
    if (joined && presence !== 'reconnecting') {
      presence = 'reconnecting';
      // The server moves a call to a steadier path by resuming its link, and most drops heal within
      // a second: the sound goes on meanwhile, so the screen only says so when it takes longer.
      clearTimeout(reconnectNotice);
      reconnectNotice = setTimeout(() => {
        if (presence === 'reconnecting' && !active.aborted) callbacks.onReconnecting();
      }, 1500);
    }
  }
  function checkPublications() {
    if (active.aborted) return false;
    if (room.remoteParticipants.size > 1) {
      fail(new Error('Unexpected third participant in a one-to-one call.'));
      return false;
    }
    // LiveKit enables its cryptor per participant. A clear publication from the same
    // sender could otherwise disable decryption even on a previously encrypted track.
    for (const peer of room.remoteParticipants.values()) {
      for (const pub of peer.trackPublications.values()) {
        if (pub.trackInfo?.encryption !== Encryption_Type.GCM) {
          fail(new Error('The other participant published unencrypted media.'));
          return false;
        }
      }
    }
    return true;
  }
  function updatePeerState(next: PeerState) {
    if (next.muted === peerState.muted && next.videoPaused === peerState.videoPaused && next.speaking === peerState.speaking) return;
    peerState = next;
    callbacks.onPeerState?.(next);
  }
  function updateQuality(peer?: RemoteParticipant) {
    const local = linkQualityOf(room.localParticipant.connectionQuality);
    const remote = peer && linkQualityOf(peer.connectionQuality);
    if (local !== quality.local || remote !== quality.remote) {
      quality.local = local;
      quality.remote = remote;
      callbacks.onQuality?.({ ...quality });
      tuneAudio();
    }
    const weak = weakLink(local) || weakLink(remote);
    if (weak || !peer || (!local && !remote)) {
      clearTimeout(cameraRecovery);
      cameraRecovery = undefined;
      // Down at once; back up only once the connection has held for a while.
      if (weak) cameraCap = lower(cameraCap ?? VideoQuality.HIGH, weakCameraCap(local, remote));
    } else if (cameraCap !== undefined && cameraRecovery === undefined) {
      cameraRecovery = setTimeout(() => {
        cameraRecovery = undefined;
        if (active.aborted || room.state !== ConnectionState.Connected) return;
        cameraCap = undefined;
        syncPeer();
      }, CAMERA_RECOVERY_MS);
    }
  }
  function syncPeer() {
    if (!checkPublications() || room.state !== ConnectionState.Connected || !verifiedRoom) return;
    const peer = room.remoteParticipants.values().next().value;
    updateQuality(peer);
    if (!peer) {
      updatePeerState({ muted: false, videoPaused: false, speaking: false });
      if (hadPeer && !peerTimer) {
        reconnecting();
        callbacks.onPeerGone?.(true);
        peerTimer = setTimeout(() => fail(new Error('The other participant left the call.')), 60_000);
      }
      return;
    }
    callbacks.onPeerGone?.(false);
    clearTimeout(peerTimer);
    peerTimer = undefined;
    hadPeer = true;
    if (joined && presence !== 'connected') {
      presence = 'connected';
      clearTimeout(reconnectNotice);
      callbacks.onConnected();
    }
    const tracks: MediaStreamTrack[] = [];
    const screens: MediaStreamTrack[] = [];
    let videoPaused = false;
    if (encryptedPeers.has(peer)) {
      for (const source of [Track.Source.Microphone, Track.Source.ScreenShare, Track.Source.Camera]) {
        const pub = peer.getTrackPublication(source);
        if (!pub) continue;
        if (!pub.isDesired) pub.setSubscribed(true);
        if (source !== Track.Source.Microphone) {
          // The call UI replaces the camera with the shared screen once it has a playable track.
          const visible = remoteVideoVisible && (source !== Track.Source.Camera || screens.length === 0);
          if (pub.isEnabled !== visible) pub.setEnabled(visible);
        }
        if (source === Track.Source.Camera && pub.isSubscribed) {
          const size = dataSaver && remoteVideoSize === 'large' ? 'medium' : remoteVideoSize;
          pub.setVideoQuality(lower(cameraCap ?? VideoQuality.HIGH, videoQuality[size]));
        }
        if (pub.track && pub.isSubscribed && !pub.isMuted && hasTransform(pub.track.receiver)) {
          const output = source === Track.Source.ScreenShare ? screens : tracks;
          output.push(pub.track.mediaStreamTrack);
          // The server stops a picture the connection can't carry, so the sound keeps going.
          if (source === Track.Source.Camera && remoteVideoVisible && pub.track.streamState === Track.StreamState.Paused) videoPaused = true;
        }
      }
    }
    const mic = peer.getTrackPublication(Track.Source.Microphone);
    updatePeerState({ muted: !!mic?.isMuted, videoPaused, speaking: peer.isSpeaking && !mic?.isMuted });
    remote(tracks);
    remoteScreen(screens);
  }
  // A weak connection on either side, or the data saver, gets the lighter voice stream; it goes back up with the network.
  let tuning = Promise.resolve();
  function tuneAudio() {
    tuning = tuning.then(async () => {
      const sender = microphone?.sender;
      if (active.aborted || !sender) return;
      const parameters = sender.getParameters();
      const encoding = parameters.encodings?.[0];
      const target = dataSaver || weakLink(quality.local) || weakLink(quality.remote) ? WEAK_AUDIO_BITRATE : AUDIO_BITRATE;
      if (!encoding || encoding.maxBitrate === target) return;
      encoding.maxBitrate = target;
      await sender.setParameters(parameters);
    }).catch(() => undefined);
  }

  let workerReady!: () => void;
  const ready = new Promise<void>(resolve => { workerReady = resolve; });
  room.prependListener(RoomEvent.TrackPublished, pub => {
    // Reconnect can replay a buffered publication after its participant's map changed.
    if (pub.trackInfo?.encryption !== Encryption_Type.GCM) fail(new Error('The other participant published unencrypted media.'));
    else checkPublications();
  });
  room.prependListener(RoomEvent.ConnectionStateChanged, state => {
    if (state === ConnectionState.Connected) checkPublications();
  });
  room.on(RoomEvent.ParticipantEncryptionStatusChanged, (enabled, participant) => {
    if (active.aborted || !participant) return;
    if (!enabled) { fail(unavailable()); return; }
    if (participant === room.localParticipant) workerReady();
    else {
      const peer = room.remoteParticipants.get(participant.identity);
      if (peer === participant) encryptedPeers.add(peer);
    }
    syncPeer();
  });
  room.localParticipant.on(ParticipantEvent.LocalSenderCreated, (sender, track) => {
    // This also runs for senders that LiveKit recreates during a full reconnect.
    if (!room.localParticipant.isE2EEEnabled || !hasTransform(sender)) {
      track.mediaStreamTrack.enabled = false;
      fail(unavailable());
    }
  });
  room.on(RoomEvent.ConnectionQualityChanged, syncPeer);
  room.on(RoomEvent.ActiveSpeakersChanged, syncPeer).on(RoomEvent.TrackStreamStateChanged, syncPeer);
  // A frame that fails to decrypt is dropped, never played in the clear. A few of those
  // can happen around a join or a reconnect, so only a steady run of them ends the call.
  // LiveKit reports them at most once a second per track; anything else is fatal.
  let badFrames: number[] = [];
  room.on(RoomEvent.EncryptionError, error => {
    if (active.aborted) return;
    if (!(error instanceof Error) || !/^(InvalidKey|MissingKey): /.test(error.message)) { fail(unavailable()); return; }
    const now = Date.now();
    badFrames = badFrames.filter(at => now - at < 15_000);
    // Count seconds, not reports: sound and picture report the same trouble separately.
    if (now - (badFrames.at(-1) ?? 0) >= 900) badFrames.push(now);
    if (badFrames.length >= 5) fail(unavailable());
  })
    .on(RoomEvent.Disconnected, () => fail(new Error('Call disconnected.')))
    .on(RoomEvent.ParticipantConnected, syncPeer).on(RoomEvent.ParticipantDisconnected, syncPeer)
    .on(RoomEvent.TrackPublished, syncPeer).on(RoomEvent.TrackUnpublished, syncPeer)
    .on(RoomEvent.TrackSubscribed, track => {
      if (!hasTransform(track.receiver)) fail(unavailable());
      else syncPeer();
    })
    .on(RoomEvent.TrackUnsubscribed, syncPeer)
    .on(RoomEvent.TrackMuted, syncPeer).on(RoomEvent.TrackUnmuted, syncPeer)
    .on(RoomEvent.Reconnecting, reconnecting).on(RoomEvent.SignalReconnecting, reconnecting)
    .on(RoomEvent.Reconnected, () => {
      if (!active.aborted) syncLocal();
      syncPeer();
      // A full reconnect publishes the microphone again at the starting rate.
      tuneAudio();
    });
  signal.addEventListener('abort', abort, { once: true });

  function syncLocal() {
    if (active.aborted) return;
    if (microphone && !held) callbacks.onMicrophoneMuted?.(microphone.isMuted);
    local(Array.from(owned).filter(t => t.source !== Track.Source.ScreenShare)
      .map(t => t.mediaStreamTrack).filter(t => t.readyState === 'live'));
  }
  async function publish(track: LocalTrack) {
    track.mediaStreamTrack.enabled = false;
    if (active.aborted) { track.stop(); active.throwIfAborted(); }
    owned.add(track);
    try {
      if (!room.isE2EEEnabled) throw unavailable();
      const options: TrackPublishOptions = { source: track.source };
      // The camera's own size: a track with effects sends what they draw, at the same size.
      const { width = 0, height = 0 } = track.getSourceTrackSettings();
      // Smaller cameras use the SDK's lower layers so the same resolution isn't encoded twice.
      if (track.source === Track.Source.Camera && Math.min(width, height) > VideoPresets.h360.height) options.videoSimulcastLayers = cameraLayers;
      if (track.source === Track.Source.ScreenShare) {
        options.degradationPreference = 'maintain-resolution';
        options.screenShareEncoding = ScreenSharePresets.h1080fps15.encoding;
      }
      const pub = await room.localParticipant.publishTrack(track, options);
      active.throwIfAborted();
      if (!room.isE2EEEnabled || pub.trackInfo?.encryption !== Encryption_Type.GCM || !hasTransform(track.sender)) {
        fail(unavailable());
        active.throwIfAborted();
      }
      track.mediaStreamTrack.enabled = !track.isMuted;
      if (track.source === Track.Source.Microphone) {
        microphone = track;
        // LiveKit can replace an unplugged mic or mute it after recovery fails.
        // Follow that track for both the call controls and the local media stream.
        track.on(TrackEvent.Muted, syncLocal).on(TrackEvent.Unmuted, syncLocal).on(TrackEvent.Restarted, syncLocal);
        tuneAudio();
      }
      syncLocal();
      return track;
    } catch (error) {
      owned.delete(track);
      track.stop();
      throw error;
    }
  }
  const cameraOptions = () => ({ ...(cameraDevice ? { deviceId: { exact: cameraDevice } } : { facingMode: facing }), resolution: cameraResolution(dataSaver) });
  async function setScreenShare(enabled: boolean) {
    active.throwIfAborted();
    if (!enabled) {
      if (screen) {
        const previous = screen;
        screen = undefined;
        owned.delete(previous);
        previous.stop();
        callbacks.onSharing(false);
        await room.localParticipant.unpublishTrack(previous);
      }
      return;
    }
    if (screen) return;
    // Open the browser picker in the original click, before any asynchronous work.
    const tracks = await createLocalScreenTracks({ audio: false, resolution: ScreenSharePresets.h1080fps15.resolution });
    const track = tracks.find(t => t.source === Track.Source.ScreenShare);
    for (const other of tracks) if (other !== track) other.stop();
    if (!track) throw new Error('No screen selected');
    await publish(track);
    if (track.mediaStreamTrack.readyState === 'ended') {
      owned.delete(track);
      await room.localParticipant.unpublishTrack(track);
      return;
    }
    screen = track;
    track.mediaStreamTrack.addEventListener('ended', () => {
      // LiveKit unpublishes a screen track when the browser ends capture.
      if (screen !== track || active.aborted) return;
      screen = undefined;
      owned.delete(track);
      callbacks.onSharing(false);
    }, { once: true });
    callbacks.onSharing(true);
  }
  async function setCamera(enabled: boolean) {
    if (enabled === !!camera) return;
    if (enabled) {
      let track: LocalTrack;
      try {
        track = await createLocalVideoTrack(cameraOptions());
      } catch (error) {
        // The camera picked by name was unplugged: any camera on the chosen side will do.
        if (!cameraDevice) throw error;
        cameraDevice = undefined;
        track = await createLocalVideoTrack(cameraOptions());
      }
      // The effects go on before the camera is sent, so not one frame leaves without them.
      await applyVideoEffects(track, videoEffects).catch(() => undefined);
      camera = await publish(track);
    } else if (camera) {
      const previous = camera;
      camera = undefined;
      previous.stop();
      owned.delete(previous);
      syncLocal();
      await room.localParticipant.unpublishTrack(previous, true);
    }
  }
  async function unmute(mic: LocalAudioTrack) {
    await mic.unmute();
    mic.stopOnMute = false;
  }
  function change(operation: () => Promise<void>) {
    work = work.then(() => { active.throwIfAborted(); return operation(); });
    const result = untilAborted(work, active);
    work = work.catch(() => undefined);
    return result;
  }

  try {
    await untilAborted(room.setE2EEEnabled(true), active);
    // The relay is one more way in, tried alongside the direct ones: the connection takes
    // whichever works best, and the relay only on a network that lets nothing else through.
    const relay = await untilAborted(mediaRelay(grant.url), active);
    await untilAborted(room.connect(grant.url, grant.token, { autoSubscribe: false, ...(relay && { rtcConfig: { iceServers: relay } }) }), active);
    if (room.name !== callId || room.localParticipant.identity !== grant.identity) throw new Error('Unexpected call room.');
    try {
      await untilAborted(ready, AbortSignal.any([active, AbortSignal.timeout(8_000)]));
    } catch {
      active.throwIfAborted();
      throw unavailable();
    }
    active.throwIfAborted();
    verifiedRoom = true;
    syncPeer();
    active.throwIfAborted();
    // Receiving has started. The devices were opened while joining: negotiate their
    // encrypted publications in parallel on video calls.
    const tracks = await untilAborted(capture.then(opened => Promise.all(opened.map(async track => {
      if (track.source === Track.Source.Camera) await applyVideoEffects(track, videoEffects).catch(() => undefined);
      return publish(track);
    }))), active);
    active.throwIfAborted();
    const mic = tracks.find(track => track.source === Track.Source.Microphone);
    if (!(mic instanceof LocalAudioTrack)) throw new DOMException('No microphone available.', 'NotFoundError');
    camera = tracks.find(track => track.source === Track.Source.Camera);
    joined = true;
    syncPeer();
    active.throwIfAborted();
    // The voice goes out at once; the filter joins it as soon as it has loaded.
    if (noiseFilter) void change(() => filterMicrophone(mic, true)).catch(() => undefined);
    return {
      close: () => close(),
      setMuted: muted => change(async () => {
        if (muted) await mic.mute(); else await unmute(mic);
        if (active.aborted) mic.stop(); else syncLocal();
      }),
      setCamera: enabled => change(() => setCamera(enabled)),
      setScreenShare,
      setRemoteVideoVisible: visible => {
        remoteVideoVisible = visible;
        syncPeer();
      },
      setRemoteVideoSize: size => {
        if (size === remoteVideoSize) return;
        remoteVideoSize = size;
        syncPeer();
      },
      switchCamera: next => change(async () => {
        if (next === facing && !cameraDevice) return;
        const before = { facing, cameraDevice };
        facing = next;
        cameraDevice = undefined;
        if (!(camera instanceof LocalVideoTrack)) return;
        try {
          // The new camera goes into the same publication: nothing to negotiate again, so it
          // takes a moment instead of seconds and the other person's picture never drops out.
          // Phones open one camera at a time, so LiveKit lets go of this one first. Effects follow.
          await camera.restartTrack(cameraOptions());
        } catch (error) {
          // The other side is missing or busy: back to the camera that was on.
          ({ facing, cameraDevice } = before);
          await camera.restartTrack(cameraOptions()).catch(() => undefined);
          throw error;
        } finally {
          if (!active.aborted) syncLocal();
        }
      }),
      setInput: (kind, deviceId) => change(async () => {
        const track = kind === 'audioinput' ? mic : camera;
        try {
          if (track) await moveInput(track, deviceId);
        } finally {
          // The device that now plays, new or taken back.
          if (!active.aborted) syncLocal();
        }
        if (kind === 'videoinput') cameraDevice = deviceId; else micDevice = deviceId;
      }),
      setNoiseFilter: enabled => change(async () => {
        noiseFilter = enabled;
        await filterMicrophone(mic, enabled);
      }),
      setVideoEffects: effects => change(async () => {
        videoEffects = effects;
        if (!camera) return;
        await applyVideoEffects(camera, effects);
        // The preview shows what is sent: the picture with effects, or the plain one again.
        if (!active.aborted) syncLocal();
      }),
      setHeld: on => change(async () => {
        if (on === !!held) return;
        if (on) {
          held = { muted: mic.isMuted, camera: !!camera };
          // The device itself is let go of, because a phone lends it to one call at a time.
          // A microphone already off is still open, and LiveKit leaves it so: it opens again when it is turned on.
          mic.stopOnMute = true;
          if (mic.isMuted) mic['_mediaStreamTrack'].stop();
          await Promise.all([setScreenShare(false), setCamera(false), mic.mute()]);
          return;
        }
        const before = held;
        try {
          if (!before?.muted) await unmute(mic);
        } finally {
          held = undefined;
          if (!active.aborted) syncLocal();
        }
        if (before?.camera) await setCamera(true);
      }),
      // A muted microphone moves when it comes back on, and until then still tells its old device.
      inputDevice: kind => (kind === 'audioinput' && mic.isMuted && micDevice) || ((kind === 'audioinput' ? mic : camera)?.getSourceTrackSettings().deviceId ?? ''),
      setDataSaver: enabled => change(async () => {
        if (enabled === dataSaver) return;
        dataSaver = enabled;
        syncPeer();
        tuneAudio();
        // Sent video is sized when the camera opens: open it again at the new size.
        if (camera) {
          await setCamera(false);
          active.throwIfAborted();
          await setCamera(true);
        }
      }),
    };
  } catch (error) {
    close();
    throw error;
  }
}
