import tapUrl from './capture.worklet.ts?worker&url';
import type { CaptionsEvent, CaptionsRequest } from './captions.worker';

export type { CaptionsEvent };

/**
 * Live captions for a call or meeting: the other people's sound goes, on this device only, to a worker
 * that writes down what they say. Give it the incoming audio tracks; it reports text as it comes.
 */
export class LiveCaptions {
  private readonly worker: Worker;
  private context?: AudioContext;
  private mix?: GainNode;
  private tap?: AudioWorkletNode;
  private readonly sources = new Map<MediaStreamTrack, { node: MediaStreamAudioSourceNode; element: HTMLAudioElement }>();
  private wanted: MediaStreamTrack[] = [];
  private stopped = false;
  private language = 'en';
  private readonly wake = () => void this.context?.resume().catch(() => undefined);

  constructor(onEvent: (event: CaptionsEvent) => void) {
    this.worker = new Worker(new URL('./captions.worker.ts', import.meta.url), { type: 'module', name: 'captions' });
    this.worker.onmessage = (event: MessageEvent<CaptionsEvent>) => onEvent(event.data);
    this.worker.onerror = () => onEvent({ type: 'failed' });
  }

  /**
   * `language`: a code, or 'auto' to find out per sentence. `gpu`: may use the graphics chip and the
   * larger model (not with "Use less data").
   */
  async start(language: string, gpu: boolean) {
    this.language = language;
    const context = new AudioContext({ latencyHint: 'playback' });
    this.context = context;
    await context.audioWorklet.addModule(tapUrl);
    if (this.stopped) return;
    const tap = new AudioWorkletNode(context, 'caption-tap', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit',
    });
    const mix = context.createGain();
    // The tap is pulled by the speakers' clock, but heard nowhere.
    const silent = context.createGain();
    silent.gain.value = 0;
    mix.connect(tap).connect(silent).connect(context.destination);
    this.mix = mix;
    this.tap = tap;
    const channel = new MessageChannel();
    tap.port.postMessage(channel.port1, [channel.port1]);
    this.send({ type: 'start', language: this.language, sampleRate: context.sampleRate, audio: channel.port2, gpu }, [channel.port2]);
    this.setTracks(this.wanted);
    // Sound starts only after a tap on some browsers: the next one starts it.
    if (context.state !== 'running') {
      document.addEventListener('pointerdown', this.wake, { once: true, capture: true });
      this.wake();
    }
  }

  /** The other people's audio tracks, as they are now. */
  setTracks(tracks: MediaStreamTrack[]) {
    this.wanted = tracks;
    const { context, mix } = this;
    if (!context || !mix || this.stopped) return;
    const live = new Set(tracks.filter(track => track.readyState === 'live'));
    for (const [track, { node, element }] of this.sources) {
      if (live.has(track)) continue;
      node.disconnect();
      element.srcObject = null;
      this.sources.delete(track);
    }
    for (const track of live) {
      if (this.sources.has(track)) continue;
      const stream = new MediaStream([track]);
      const node = context.createMediaStreamSource(stream);
      node.connect(mix);
      // Chrome lets a call's incoming sound into Web Audio only while a media element plays it too.
      const element = new Audio();
      element.muted = true;
      element.srcObject = stream;
      void element.play().catch(() => undefined);
      this.sources.set(track, { node, element });
    }
  }

  setLanguage(language: string) {
    this.language = language;
    this.send({ type: 'language', language });
  }

  stop() {
    this.stopped = true;
    document.removeEventListener('pointerdown', this.wake, { capture: true });
    this.worker.terminate();
    for (const { node, element } of this.sources.values()) {
      node.disconnect();
      element.srcObject = null;
    }
    this.sources.clear();
    this.tap?.port.close();
    this.tap?.disconnect();
    void this.context?.close().catch(() => undefined);
  }

  private send(message: CaptionsRequest, transfer: Transferable[] = []) {
    if (!this.stopped) this.worker.postMessage(message, transfer);
  }
}
