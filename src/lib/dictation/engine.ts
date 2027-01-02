/**
 * Speaking instead of typing, by one of two ways:
 * - `device`: Whisper large-v3-turbo on the graphics chip of a computer. Nothing that is said leaves it.
 * - `browser`: the browser's own speech service, where the big model can't run. Most browsers send the
 *   sound to their maker, so it is used only after the person agreed to that.
 */
import type { CaptionsEvent, CaptionsRequest } from '@/lib/captions/captions.worker';
import tapUrl from '@/lib/captions/capture.worklet.ts?worker&url';
import { BEST_MODEL, hasModel } from '@/lib/captions/models';
import { warmAi } from '@/lib/ai/model';
import { correctsSpelling, spelled } from '@/lib/ai/spelling';
import { ownLanguages, speechTag } from '@/lib/dictation/languages';
import { spokenText } from '@/lib/dictation/text';
import { t } from '@/lib/i18n';

export type DictationEngine = 'device' | 'browser';

export interface DictationEvents {
  /** The microphone is on. */
  onListening(): void;
  /** What is being said, before it is certain; '' once it is written or was nothing. */
  onPartial(text: string): void;
  /** A finished sentence. */
  onText(text: string, language: string): void;
  /** Over: by itself, after stop(), or because of `error`. */
  onEnd(error?: Error): void;
}

export interface Dictation {
  setLanguage(language: string): void;
  /** How loud it is now, 0 to 1. Undefined where the browser doesn't tell. */
  level(): number | undefined;
  /** Turns the microphone off and writes down the last words. */
  stop(): void;
  /** Turns it off and drops what is not written yet. */
  discard(): void;
}

/** With nobody speaking for this long, the microphone goes off by itself. */
const SILENCE_MS = 60_000;

// Which ways there are here

interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
}
interface RecognitionResult { isFinal: boolean; 0: { transcript: string } }
type RecognitionEvent = Event & { resultIndex: number; results: ArrayLike<RecognitionResult> };
const scope = globalThis as typeof globalThis & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
const Recognizer = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;

const onPhone = () => /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let checked: Promise<boolean> | undefined;
/** Whether the big model runs here: a computer whose graphics chip has 16-bit floats and room for it. */
export function deviceCanListen(): Promise<boolean> {
  checked ??= (async () => {
    if (onPhone() || !navigator.gpu || typeof AudioWorkletNode === 'undefined' || typeof caches === 'undefined') return false;
    try {
      const adapter = await navigator.gpu.requestAdapter();
      return !!adapter?.features.has('shader-f16') && adapter.limits.maxStorageBufferBindingSize >= 256 * 1024 * 1024;
    } catch {
      return false;
    }
  })();
  return checked;
}
export const browserCanListen = () => !!Recognizer && !!navigator.mediaDevices?.getUserMedia;

// The model

export interface ModelState {
  status: 'unknown' | 'missing' | 'downloading' | 'here';
  /** 0 to 1 while it downloads. */
  progress: number;
}
let model: ModelState = { status: 'unknown', progress: 0 };
const listeners = new Set<() => void>();
function setModel(next: ModelState) {
  model = next;
  for (const listener of listeners) listener();
}
export const modelState = () => model;
export function subscribeModel(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Looks again whether the model is here: it can be cleared in Storage. */
export async function checkModel(): Promise<boolean> {
  if (model.status === 'downloading') return false;
  const here = await hasModel(BEST_MODEL);
  if (modelState().status !== 'downloading') setModel({ status: here ? 'here' : 'missing', progress: 0 });
  return here;
}

let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
const hearers = new Set<(event: CaptionsEvent) => void>();
function close() {
  clearTimeout(idle);
  worker?.terminate();
  worker = undefined;
}
/** One worker for all: starting the model takes seconds, so it stays a few minutes after the last use. */
function open(): Worker {
  clearTimeout(idle);
  if (worker) return worker;
  worker = new Worker(new URL('../captions/captions.worker.ts', import.meta.url), { type: 'module', name: 'dictation' });
  worker.onmessage = ({ data }: MessageEvent<CaptionsEvent>) => { for (const hear of [...hearers]) hear(data); };
  worker.onerror = () => { for (const hear of [...hearers]) hear({ type: 'failed' }); };
  return worker;
}
function rest() {
  clearTimeout(idle);
  idle = setTimeout(close, 3 * 60_000);
}
const send = (message: CaptionsRequest, transfer: Transferable[] = []) => open().postMessage(message, transfer);

let stopDownload: (() => void) | undefined;
/** Downloads the model once. What has arrived whole is kept when it stops halfway. */
export function downloadModel(): Promise<void> {
  if (model.status === 'downloading') return Promise.resolve();
  setModel({ status: 'downloading', progress: 0 });
  void navigator.storage?.persist?.().catch(() => undefined);
  return new Promise((resolve, reject) => {
    const end = (here: boolean) => {
      hearers.delete(hear);
      stopDownload = undefined;
      setModel({ status: here ? 'here' : 'missing', progress: 0 });
    };
    const hear = (event: CaptionsEvent) => {
      if (event.type === 'progress') setModel({ status: 'downloading', progress: event.total ? event.loaded / event.total : 0 });
      else if (event.type === 'ready') {
        end(true);
        rest();
        resolve();
      } else if (event.type === 'failed') {
        end(false);
        close();
        reject(new Error(t('Check your connection and free space.')));
      }
    };
    stopDownload = () => {
      end(false);
      close();
      resolve();
    };
    hearers.add(hear);
    send({ type: 'prepare' });
  });
}
export const cancelDownload = () => stopDownload?.();

// Listening

const noMicrophone = (error: unknown) => error instanceof DOMException && error.name === 'NotAllowedError'
  ? new Error(t('Allow microphone access to dictate.')) : error instanceof DOMException && error.name === 'NotFoundError'
    ? new Error(t('No microphone found.')) : error instanceof Error ? error : new Error(String(error));

function onDevice(language: string, events: DictationEvents): Dictation {
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let analyser: AnalyserNode | undefined;
  let port: MessagePort | undefined;
  let over = false;
  let stopping = false;
  let silence: ReturnType<typeof setTimeout> | undefined;
  const samples = new Float32Array(1024);
  let loudest = 0;

  const microphoneOff = () => {
    clearTimeout(silence);
    for (const track of stream?.getTracks() ?? []) track.stop();
    port?.close();
    void context?.close().catch(() => undefined);
    stream = context = analyser = port = undefined;
  };
  const end = (error?: Error) => {
    if (over) return;
    over = true;
    hearers.delete(hear);
    microphoneOff();
    if (worker) rest();
    events.onEnd(error);
  };
  const waitForWords = () => {
    clearTimeout(silence);
    silence = setTimeout(() => dictation.stop(), SILENCE_MS);
  };
  const hear = (event: CaptionsEvent) => {
    if (event.type === 'speech') clearTimeout(silence);
    else if (event.type === 'text') {
      const text = event.text && spokenText(event.text, event.language);
      if (!event.final) events.onPartial(text);
      else {
        events.onPartial('');
        if (text) events.onText(text, event.language);
        if (!stopping) waitForWords();
      }
    } else if (event.type === 'finished') end();
    else if (event.type === 'failed') {
      close();
      end(new Error(t('The speech model could not start.')));
    }
  };

  const dictation: Dictation = {
    setLanguage: (next) => {
      language = next;
      if (port && !over) send({ type: 'language', language: next });
    },
    level: () => {
      if (!analyser) return 0;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const loud = Math.sqrt(sum / samples.length);
      // Against the loudest of late: a faint microphone moves it as well.
      loudest = Math.max(loud, loudest * 0.997, 0.003);
      return loud / loudest;
    },
    stop: () => {
      if (over || stopping) return;
      stopping = true;
      // Not listening yet: there is nothing to write down.
      if (!port) {
        end();
        return;
      }
      // The last piece of sound is still on its way to the worker.
      setTimeout(() => {
        if (over) return;
        send({ type: 'finish' });
        microphoneOff();
      }, 150);
    },
    discard: () => {
      if (over) return;
      if (port || stopping) send({ type: 'discard' });
      end();
    },
  };

  void (async () => {
    try {
      const asked = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      if (over) {
        for (const track of asked.getTracks()) track.stop();
        return;
      }
      stream = asked;
      // A microphone that is unplugged, or taken away by the system, ends it like Done does.
      asked.getAudioTracks()[0]?.addEventListener('ended', () => dictation.stop());
      const sound = new AudioContext();
      context = sound;
      void sound.resume().catch(() => undefined);
      await sound.audioWorklet.addModule(tapUrl);
      if (over) return;
      const source = sound.createMediaStreamSource(asked);
      analyser = sound.createAnalyser();
      analyser.fftSize = samples.length;
      const tap = new AudioWorkletNode(sound, 'caption-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
      const silent = sound.createGain();
      silent.gain.value = 0;
      source.connect(analyser);
      source.connect(tap).connect(silent).connect(sound.destination);
      const channel = new MessageChannel();
      port = tap.port;
      hearers.add(hear);
      send({ type: 'dictate', language, likely: ownLanguages(), sampleRate: sound.sampleRate, audio: channel.port2 }, [channel.port2]);
      tap.port.postMessage(channel.port1, [channel.port1]);
      waitForWords();
      events.onListening();
    } catch (error) {
      end(noMicrophone(error));
    }
  })();
  // The model starts while the browser asks for the microphone.
  open();
  return dictation;
}

function inBrowser(language: string, events: DictationEvents): Dictation {
  const codeOf = (chosen: string) => chosen === 'auto' ? ownLanguages()[0] ?? 'en' : chosen;
  let code = codeOf(language);
  const recognition = new Recognizer!();
  recognition.lang = speechTag(code);
  recognition.interimResults = true;
  // Chrome on Android repeats earlier words in a long session: there each sentence is one of its own.
  recognition.continuous = !/Android/.test(navigator.userAgent);
  let over = false;
  let stopping = false;
  let heard = Date.now();
  let partial = '';
  let taken = -1;
  const end = (error?: Error) => {
    if (over) return;
    over = true;
    events.onPartial('');
    // Some browsers end without making the last words final.
    if (partial && stopping && !error) events.onText(spokenText(partial, code), code);
    partial = '';
    events.onEnd(error);
  };
  const start = () => {
    taken = -1;
    recognition.start();
  };
  recognition.addEventListener('start', () => { if (!over) events.onListening(); });
  recognition.addEventListener('result', (event) => {
    if (over) return;
    heard = Date.now();
    const { resultIndex, results } = event as RecognitionEvent;
    partial = '';
    for (let index = resultIndex; index < results.length; index++) {
      const words = results[index][0].transcript;
      if (!results[index].isFinal) partial += words;
      else if (index > taken) {
        taken = index;
        const text = spokenText(words, code);
        if (text) events.onText(text, code);
      }
    }
    events.onPartial(spokenText(partial, code));
  });
  recognition.addEventListener('error', (event) => {
    const reason = (event as Event & { error?: string }).error;
    if (reason === 'no-speech' || reason === 'aborted') return;
    end(new Error(reason === 'not-allowed' || reason === 'service-not-allowed' ? t('Allow microphone access to dictate.')
      : reason === 'audio-capture' ? t('No microphone found.')
        : reason === 'network' ? t('Check your connection.')
          : reason === 'language-not-supported' ? t('This browser does not know this language.') : t('Could not listen')));
  });
  // It stops after each pause: it goes on until the person is done, or has long said nothing.
  recognition.addEventListener('end', () => {
    if (over) return;
    if (stopping || Date.now() - heard > SILENCE_MS) {
      end();
      return;
    }
    if (partial) {
      events.onText(spokenText(partial, code), code);
      partial = '';
      events.onPartial('');
    }
    try {
      start();
    } catch {
      end();
    }
  });
  try {
    start();
  } catch (error) {
    queueMicrotask(() => end(error instanceof Error ? error : undefined));
  }
  return {
    setLanguage: (next) => {
      code = codeOf(next);
      recognition.lang = speechTag(code);
      // It ends, and begins again in the new language.
      if (!over && !stopping) recognition.stop();
    },
    level: () => undefined,
    stop: () => {
      if (over || stopping) return;
      stopping = true;
      recognition.stop();
      // A service that never answers must not keep the bar open.
      setTimeout(() => end(), 4000);
    },
    discard: () => {
      if (over) return;
      partial = '';
      end();
      recognition.abort();
    },
  };
}

/**
 * Corrects the spelling of each sentence before it is handed on, where the assistant's model is there for it.
 * They come out in the order they were said, and the end waits for the last one.
 */
function corrected(events: DictationEvents, assisted: boolean): DictationEvents & { drop(): void } {
  let queue: Promise<void> | undefined;
  let dropped = false;
  let waiting = 0;
  return {
    onListening: events.onListening,
    // A sentence being corrected stays in sight until it is in the field.
    onPartial: (text) => { if (text || !waiting) events.onPartial(text); },
    onText: (text, language) => {
      if (!queue && !(assisted && correctsSpelling(language))) {
        events.onText(text, language);
        return;
      }
      waiting++;
      events.onPartial(text);
      const mine: Promise<void> = (queue ?? Promise.resolve()).then(async () => {
        const right = assisted && correctsSpelling(language) && !dropped ? await spelled(text) : text;
        waiting--;
        if (queue === mine) queue = undefined;
        if (dropped) return;
        if (!waiting) events.onPartial('');
        events.onText(spokenText(right, language), language);
      });
      queue = mine;
    },
    onEnd: (error) => {
      if (!queue || dropped) events.onEnd(error);
      else void queue.then(() => events.onEnd(error));
    },
    drop: () => { dropped = true; },
  };
}

let current: Dictation | undefined;
/**
 * Starts listening. There is one microphone: a dictation under way elsewhere ends.
 * `assisted`: the assistant may correct the spelling.
 */
export function startDictation(engine: DictationEngine, language: string, assisted: boolean, events: DictationEvents): Dictation {
  current?.discard();
  const careful = corrected(events, assisted);
  // Its model takes a while to start, so that begins with the first words.
  if (assisted && correctsSpelling(language === 'auto' ? ownLanguages()[0] ?? '' : language)) warmAi();
  const session = (engine === 'device' ? onDevice : inBrowser)(language, careful);
  current = { ...session, discard: () => { careful.drop(); session.discard(); } };
  return current;
}
