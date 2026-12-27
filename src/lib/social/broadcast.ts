import type { NostrSigner } from '@nostrify/nostrify';
import { useSyncExternalStore } from 'react';

import { t } from '@/lib/i18n';
import { signedPost } from '@/lib/nip05';
import { PUSH_SERVER } from '@/lib/push/client';
import type { LiveStream } from '@/lib/social/live';

/**
 * Live video from this device. The camera goes over WebRTC (WHIP) to our server, which serves it
 * as HLS to everyone watching. It belongs to the app rather than to a page, so it goes on while
 * its owner looks at something else.
 */
export type BroadcastPhase = 'off' | 'preview' | 'connecting' | 'live' | 'reconnecting' | 'lost' | 'over';

export interface Broadcast {
  phase: BroadcastPhase;
  camera?: MediaStream;
  /** Where others watch it: the stream's own `streaming` address. */
  watch?: string;
  /** The announced stream. */
  stream?: LiveStream;
  muted: boolean;
  facing: 'user' | 'environment';
}

interface Pass {
  publish: string;
  watch: string;
  token: string;
  until: number;
}

const OFF: Broadcast = { phase: 'off', muted: false, facing: 'user' };
const MAX_BITRATE = 2_500_000;
/** Tries to get back on after the connection drops: about two minutes in all. */
const RETRIES = [1, 2, 4, 8, 15, 30, 30, 30];

let state: Broadcast = OFF;
let pass: Pass | undefined;
let connection: RTCPeerConnection | undefined;
let session: string | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let end: ReturnType<typeof setTimeout> | undefined;
let attempts = 0;
/** Goes up with every start and stop, so late answers for an older one are dropped. */
let turn = 0;
const listeners = new Set<() => void>();

function set(next: Partial<Broadcast>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useBroadcast = (): Broadcast => useSyncExternalStore(subscribe, () => state, () => OFF);

export const canBroadcast = (): boolean =>
  !!PUSH_SERVER && typeof RTCPeerConnection !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

const cameraWish = (facing: Broadcast['facing']): MediaTrackConstraints => ({
  facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 },
});

/** Turns the camera on so its owner sees themselves before anyone else does. */
export async function openCamera(): Promise<void> {
  if (state.phase !== 'off') return;
  const mine = ++turn;
  let camera: MediaStream;
  try {
    camera = await navigator.mediaDevices.getUserMedia({
      video: cameraWish(state.facing),
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch {
    throw new Error(t('Allow the camera and microphone, then try again.'));
  }
  if (mine !== turn) {
    camera.getTracks().forEach(track => track.stop());
    return;
  }
  set({ phase: 'preview', camera, muted: false });
}

export function toggleSound(): void {
  const muted = !state.muted;
  state.camera?.getAudioTracks().forEach(track => { track.enabled = !muted; });
  set({ muted });
}

/** Front camera to back, or the other way, without stopping the stream. */
export async function flipCamera(): Promise<void> {
  const { camera } = state;
  const [old] = camera?.getVideoTracks() ?? [];
  if (!camera || !old) return;
  const mine = turn;
  const facing = state.facing === 'user' ? 'environment' : 'user';
  // Phones open one camera at a time.
  old.stop();
  let track: MediaStreamTrack | undefined;
  let used = facing as Broadcast['facing'];
  try {
    [track] = (await navigator.mediaDevices.getUserMedia({ video: cameraWish(facing) })).getVideoTracks();
  } catch {
    used = state.facing;
    [track] = (await navigator.mediaDevices.getUserMedia({ video: cameraWish(used) }).catch(() => undefined))?.getVideoTracks() ?? [];
  }
  if (!track) return;
  if (mine !== turn) {
    track.stop();
    return;
  }
  await connection?.getSenders().find(sender => sender.track?.kind === 'video')?.replaceTrack(track);
  set({ camera: new MediaStream([track, ...camera.getAudioTracks()]), facing: used });
}

/** Starts sending and gives the address to watch at, once the server has the picture. */
export async function startBroadcast(signer: NostrSigner): Promise<string> {
  if (!state.camera) throw new Error(t('Allow the camera and microphone, then try again.'));
  const mine = turn;
  set({ phase: 'connecting' });
  try {
    pass = await signedPost<Pass>('/live/start', {}, signer);
    await connect(mine);
    await playable(pass.watch, mine);
  } catch (error) {
    if (mine === turn) {
      hangUp();
      set({ phase: 'preview' });
    }
    throw error;
  }
  if (mine !== turn || !pass) throw new Error(t('Something went wrong. Try again.'));
  attempts = 0;
  end = setTimeout(() => {
    const { stream } = state;
    stopBroadcast();
    // BroadcastDock marks it over for everyone.
    if (stream) set({ phase: 'over', stream });
  }, Math.max(0, pass.until * 1000 - Date.now()));
  window.addEventListener('beforeunload', keepOpen);
  set({ phase: 'live', watch: pass.watch });
  return pass.watch;
}

export const setBroadcastStream = (stream: LiveStream): void => set({ stream });

/** Camera and connection off. The stream's event is marked over separately (useEndStream). */
export function stopBroadcast(): void {
  turn++;
  clearTimeout(end);
  window.removeEventListener('beforeunload', keepOpen);
  hangUp();
  pass = undefined;
  state.camera?.getTracks().forEach(track => track.stop());
  state = OFF;
  set({});
}

function keepOpen(event: BeforeUnloadEvent): void {
  event.preventDefault();
}

function hangUp(): void {
  clearTimeout(retry);
  if (connection) {
    connection.onconnectionstatechange = null;
    connection.close();
    connection = undefined;
  }
  if (session && pass) {
    void fetch(session, { method: 'DELETE', headers: { Authorization: `Bearer ${pass.token}` }, keepalive: true }).catch(() => undefined);
    session = undefined;
  }
}

async function connect(mine: number): Promise<void> {
  const current = pass;
  const camera = state.camera;
  if (!current || !camera) throw new Error(t('Something went wrong. Try again.'));
  const pc = new RTCPeerConnection();
  connection = pc;
  for (const track of camera.getTracks()) {
    const video = track.kind === 'video';
    const transceiver = pc.addTransceiver(track, {
      direction: 'sendonly', streams: [camera],
      ...(video && { sendEncodings: [{ maxBitrate: MAX_BITRATE }] }),
    });
    // HLS plays H.264 everywhere, so nothing else is offered.
    if (video) {
      const h264 = RTCRtpSender.getCapabilities('video')?.codecs.filter(codec => codec.mimeType.toLowerCase() === 'video/h264') ?? [];
      if (!h264.length) throw new Error(t("This browser can't send live video."));
      transceiver.setCodecPreferences?.(h264);
    }
  }
  await pc.setLocalDescription();
  await gathered(pc);
  const response = await fetch(current.publish, {
    method: 'POST',
    headers: { 'Content-Type': 'application/sdp', Authorization: `Bearer ${current.token}` },
    body: pc.localDescription?.sdp,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(t("Live video isn't available right now."));
  // The server names the session by a path of its own; behind ours, only its last part counts.
  const secret = response.headers.get('Location')?.split(/[?#]/)[0].split('/').filter(Boolean).pop();
  if (secret) session = `${current.publish}/${encodeURIComponent(secret)}`;
  await pc.setRemoteDescription({ type: 'answer', sdp: await response.text() });
  await connected(pc);
  if (mine !== turn) {
    pc.close();
    return;
  }
  pc.onconnectionstatechange = () => {
    if (pc !== connection) return;
    if (pc.connectionState === 'failed') again(mine);
    // Often comes back by itself within a few seconds.
    else if (pc.connectionState === 'disconnected') {
      clearTimeout(retry);
      retry = setTimeout(() => { if (pc.connectionState !== 'connected') again(mine); }, 5000);
    } else if (pc.connectionState === 'connected') clearTimeout(retry);
  };
}

function again(mine: number): void {
  if (mine !== turn) return;
  hangUp();
  const wait = RETRIES[attempts++];
  if (wait === undefined) {
    set({ phase: 'lost' });
    return;
  }
  set({ phase: 'reconnecting' });
  retry = setTimeout(() => {
    connect(mine).then(() => {
      if (mine !== turn) return;
      attempts = 0;
      set({ phase: 'live' });
    }, () => again(mine));
  }, wait * 1000);
}

/** Tries once more after it gave up. */
export function resumeBroadcast(): void {
  if (state.phase !== 'lost') return;
  attempts = 0;
  again(turn);
}

function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(resolve, 2000);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState !== 'complete') return;
      clearTimeout(timer);
      resolve();
    });
  });
}

function connected(pc: RTCPeerConnection): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error(t("Couldn't connect. Try another network.")));
    const timer = setTimeout(fail, 15_000);
    const check = () => {
      if (pc.connectionState === 'connected') resolve();
      else if (pc.connectionState === 'failed') fail();
      else return;
      clearTimeout(timer);
      pc.removeEventListener('connectionstatechange', check);
    };
    pc.addEventListener('connectionstatechange', check);
    check();
  });
}

/** The first pieces take a few seconds: nobody is told of a stream that doesn't play yet. */
async function playable(watch: string, mine: number): Promise<void> {
  for (let tries = 0; tries < 20 && mine === turn; tries++) {
    const response = await fetch(watch, { cache: 'no-store', signal: AbortSignal.timeout(8000) }).catch(() => undefined);
    if (response?.ok) return;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error(t("Live video isn't available right now."));
}
