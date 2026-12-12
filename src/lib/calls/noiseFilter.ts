import { loadRnnoise, RnnoiseWorkletNode } from '@sapphi-red/web-noise-suppressor';
import workletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import wasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import simdUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';
import { LocalAudioTrack, RoomEvent, Track, type AudioProcessorOptions, type Room, type TrackProcessor } from 'livekit-client';
import { supportsNoiseFilter } from './support';

/**
 * Takes keyboards, fans, traffic and barking out of the microphone with RNNoise, a small neural network
 * that runs on this device (WebAssembly in an audio worklet), so nothing leaves it unencrypted.
 * The browser's own echo and noise handling still runs first.
 */

let wasm: Promise<ArrayBuffer> | undefined;
const load = () => (wasm ??= loadRnnoise({ url: wasmUrl, simdUrl }).catch((error: unknown) => {
  wasm = undefined;
  throw error;
}));

function isolatesVoice(track: MediaStreamTrack) {
  const settings = track.getSettings();
  return 'voiceIsolation' in settings && settings.voiceIsolation === true;
}

/** Fetch the filter while the call connects if the microphone needs it. */
export function warmNoiseFilter(track?: MediaStreamTrack) {
  if (supportsNoiseFilter() && (!track || !isolatesVoice(track))) void load().catch(() => undefined);
}

function settle<T>(work: Promise<T>, ms: number) {
  return Promise.race([work, new Promise<undefined>(resolve => setTimeout(resolve, ms))]);
}

export class NoiseFilter implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
  name = 'nostr-buzz-rnnoise';
  processedTrack?: MediaStreamTrack;
  private context?: AudioContext;
  private node?: RnnoiseWorkletNode;

  /** `onStall` runs when the audio engine stops (the system took it away): drop the filter, keep the voice. */
  constructor(private readonly onStall: () => void) {}

  async init({ track }: AudioProcessorOptions) {
    await this.build(track);
  }

  async restart({ track }: AudioProcessorOptions) {
    await this.teardown();
    // Without a processed track LiveKit publishes the new source microphone. A headset
    // switch can succeed even if its audio worklet cannot start after an interruption.
    await this.build(track).catch(() => undefined);
  }

  async destroy() {
    await this.teardown();
  }

  private async build(track: MediaStreamTrack) {
    // A device already isolating the voice can send it directly. Running RNNoise
    // again can remove soft syllables and costs another audio processing stage.
    if (isolatesVoice(track)) return;
    // RNNoise works on 48 kHz audio; the browser converts the microphone to it.
    const context = new AudioContext({ sampleRate: 48_000, latencyHint: 'interactive' });
    this.context = context;
    try {
      const [wasmBinary] = await Promise.all([load(), context.audioWorklet.addModule(workletUrl)]);
      if (context.state !== 'running') await settle(context.resume(), 1000);
      if (context.state !== 'running') throw new Error('Audio processing is not running.');
      if (track.readyState === 'ended') throw new Error('Microphone capture ended.');
      const source = context.createMediaStreamSource(new MediaStream([track]));
      const node = new RnnoiseWorkletNode(context, { maxChannels: 1, wasmBinary });
      node.channelCount = 1;
      node.channelCountMode = 'explicit';
      const destination = context.createMediaStreamDestination();
      destination.channelCount = 1;
      source.connect(node).connect(destination);
      this.node = node;
      this.processedTrack = destination.stream.getAudioTracks()[0];
      let failed = false;
      const fallback = () => {
        if (this.context !== context || failed) return;
        failed = true;
        this.onStall();
      };
      // A worklet that throws outputs silence for the rest of its lifetime.
      node.addEventListener('processorerror', fallback, { once: true });
      context.addEventListener('statechange', () => {
        if (this.context !== context || context.state === 'running') return;
        void settle(context.resume().catch(() => undefined), 1000).then(() => {
          if (context.state !== 'running') fallback();
        });
      });
    } catch (error) {
      await this.teardown();
      throw error;
    }
  }

  private async teardown() {
    const context = this.context;
    this.context = undefined;
    this.node?.destroy();
    this.node = undefined;
    this.processedTrack?.stop();
    this.processedTrack = undefined;
    await context?.close().catch(() => undefined);
  }
}

/** Turn the filter on or off for a published microphone; when it can't run, the voice goes out as it is. */
export async function filterMicrophone(track: Track | undefined, enabled: boolean) {
  if (!(track instanceof LocalAudioTrack)) return;
  const filtered = track.getProcessor()?.name === 'nostr-buzz-rnnoise';
  if (enabled === filtered || (enabled && !supportsNoiseFilter())) return;
  if (!enabled) {
    await track.stopProcessor();
    return;
  }
  try {
    await track.setProcessor(new NoiseFilter(() => void track.stopProcessor().catch(() => undefined)));
  } catch {
    // Unfiltered is still the browser's own noise suppression.
    await track.stopProcessor().catch(() => undefined);
  }
}

/** For meetings and audio rooms: filter the microphone each time it is published, while `enabled()` says so. */
export function filterRoomMicrophone(room: Room, enabled: () => boolean) {
  const apply = () => {
    const track = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
    void filterMicrophone(track, enabled()).catch(() => undefined);
  };
  room.on(RoomEvent.LocalTrackPublished, apply);
  return apply;
}
