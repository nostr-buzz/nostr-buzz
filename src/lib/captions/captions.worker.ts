import gpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import cpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { SAMPLE_RATE } from './features';
import { CPU_MODEL, GPU_MODEL, modelFiles } from './models';
import { Whisper, type GenerationConfig, type Transcript } from './whisper';

/**
 * Live captions, off the page's thread: takes the call's incoming sound, finds where people speak,
 * and writes down each sentence with Whisper as it is said (often, on the graphics chip) and once
 * more when it ends. Nothing leaves the device; the models come from nostr.buzz and stay cached.
 */

export type CaptionsRequest =
  | { type: 'start'; language: string; sampleRate: number; audio: MessagePort; gpu: boolean }
  | { type: 'language'; language: string };

export type CaptionsEvent =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; gpu: boolean }
  /** Someone started speaking: what follows with this id is what they say. */
  | { type: 'speech'; id: number }
  | { type: 'text'; id: number; text: string; final: boolean }
  | { type: 'failed' };

interface WorkerScope {
  postMessage(message: CaptionsEvent): void;
  onmessage: ((event: MessageEvent<CaptionsRequest>) => void) | null;
}
const scope = self as unknown as WorkerScope;
const post = (event: CaptionsEvent) => scope.postMessage(event);

const CACHE = 'speech-models';

// Download

/** The model's files, from the cache or else fetched (and kept), with the progress as they come. */
async function download(urls: string[], total: number): Promise<ArrayBuffer[]> {
  const cache = await caches.open(CACHE).catch(() => undefined);
  if (cache) {
    // Files of models no longer used: each is tens of megabytes.
    const keep = new Set([...Object.values(modelFiles(GPU_MODEL)), ...Object.values(modelFiles(CPU_MODEL))].map(url => new URL(url, location.href).href));
    for (const request of await cache.keys().catch(() => [])) if (!keep.has(request.url)) await cache.delete(request).catch(() => false);
  }
  let loaded = 0;
  let reported = 0;
  const report = (force = false) => {
    if (!force && performance.now() - reported < 250) return;
    reported = performance.now();
    post({ type: 'progress', loaded: Math.min(loaded, total), total });
  };
  const files: ArrayBuffer[] = [];
  for (const url of urls) {
    const hit = await cache?.match(url).catch(() => undefined);
    if (hit) {
      const buffer = await hit.arrayBuffer();
      loaded += buffer.byteLength;
      report();
      files.push(buffer);
      continue;
    }
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`Could not fetch ${url}: ${response.status}`);
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.byteLength;
      loaded += value.byteLength;
      report();
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
      bytes.set(part, at);
      at += part.byteLength;
    }
    await cache?.put(url, new Response(bytes, { headers: { 'Content-Type': response.headers.get('Content-Type') ?? 'application/octet-stream' } })).catch(() => undefined);
    files.push(bytes.buffer);
  }
  report(true);
  return files;
}

const json = <T,>(buffer: ArrayBuffer) => JSON.parse(new TextDecoder().decode(buffer)) as T;

async function supportsGpu() {
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    return !!adapter?.features.has('shader-f16');
  } catch {
    return false;
  }
}

async function load(gpu: boolean): Promise<Whisper> {
  const model = gpu ? GPU_MODEL : CPU_MODEL;
  const ort = gpu ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm');
  ort.env.wasm.wasmPaths = { wasm: gpu ? gpuWasm : cpuWasm };
  ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'error';
  const urls = modelFiles(model);
  const [encoder, decoder, generation, vocab] = await download([urls.encoder, urls.decoder, urls.generation, urls.vocab], model.bytes);
  return Whisper.load(ort, { encoder, decoder, generation: json<GenerationConfig>(generation), vocab: json<Record<string, number>>(vocab) }, gpu);
}

// Sound: down to 16 kHz

/** A low-pass filter, then every nth sample (with linear steps between), from the call's rate to 16 kHz. */
class Resampler {
  private readonly taps: Float32Array;
  private history: Float32Array;
  private last = 0;
  private position = 0;
  private readonly step: number;

  constructor(rate: number) {
    this.step = rate / SAMPLE_RATE;
    const count = this.step <= 1 ? 1 : 2 * Math.ceil(4 * this.step) + 1;
    const cutoff = (0.45 * SAMPLE_RATE) / rate;
    const middle = (count - 1) / 2;
    const taps = Float32Array.from({ length: count }, (_, k) => {
      if (count === 1) return 1;
      const x = k - middle;
      const sinc = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
      const blackman = 0.42 - 0.5 * Math.cos((2 * Math.PI * k) / (count - 1)) + 0.08 * Math.cos((4 * Math.PI * k) / (count - 1));
      return sinc * blackman;
    });
    const sum = taps.reduce((total, tap) => total + tap, 0);
    this.taps = taps.map(tap => tap / sum);
    this.history = new Float32Array(count - 1);
  }

  push(input: Float32Array): Float32Array {
    const { taps } = this;
    const span = this.history.length;
    const joined = new Float32Array(span + input.length);
    joined.set(this.history);
    joined.set(input, span);
    const filtered = new Float32Array(input.length + 1);
    filtered[0] = this.last;
    for (let i = 0; i < input.length; i++) {
      let sum = 0;
      for (let k = 0; k < taps.length; k++) sum += taps[k] * joined[i + span - k];
      filtered[i + 1] = sum;
    }
    this.history = joined.slice(joined.length - span);
    this.last = filtered[input.length];
    const out: number[] = [];
    while (this.position + 1 <= input.length) {
      const index = Math.floor(this.position);
      const fraction = this.position - index;
      out.push(filtered[index] * (1 - fraction) + filtered[index + 1] * fraction);
      this.position += this.step;
    }
    this.position -= input.length;
    return Float32Array.from(out);
  }
}

// Where speech is

const FRAME = 480; // 30 ms
const PRE_ROLL = 10; // kept from before the voice starts
const QUIET_END = 20; // this long without voice ends a sentence (600 ms)
const LONGEST = 400; // a sentence is cut at its quietest point by 12 s
const SHORTEST = 15; // anything shorter (450 ms of voice) is a cough or a click

interface Frame { samples: Float32Array; level: number }

class Speech {
  private floor = 0.002;
  private before: Frame[] = [];
  private frames: Frame[] = [];
  private voiced = 0;
  private quiet = 0;
  private run = 0;
  private id = 0;
  private pending = new Float32Array(0);

  constructor(private readonly onStart: (id: number) => void, private readonly onEnd: (id: number, audio: Float32Array | undefined) => void) {}

  get active() {
    return this.frames.length > 0;
  }

  get current() {
    return this.id;
  }

  /** What has been said so far in the sentence under way. */
  audio(frames = this.frames): Float32Array {
    const out = new Float32Array(frames.length * FRAME);
    frames.forEach((frame, i) => out.set(frame.samples, i * FRAME));
    return out;
  }

  push(input: Float32Array) {
    const joined = new Float32Array(this.pending.length + input.length);
    joined.set(this.pending);
    joined.set(input, this.pending.length);
    let at = 0;
    for (; at + FRAME <= joined.length; at += FRAME) this.frame(joined.slice(at, at + FRAME));
    this.pending = joined.slice(at);
  }

  private frame(samples: Float32Array) {
    let energy = 0;
    for (const sample of samples) energy += sample * sample;
    const level = Math.sqrt(energy / samples.length);
    // The background's level follows quiet moments quickly and loud ones slowly.
    this.floor = level < this.floor ? this.floor * 0.9 + level * 0.1 : Math.min(this.floor * 1.0005, 0.05);
    const voice = level > Math.max(this.floor * 3, 0.004);
    const frame = { samples, level };
    if (!this.active) {
      this.run = voice ? this.run + 1 : 0;
      this.before.push(frame);
      if (this.before.length > PRE_ROLL) this.before.shift();
      if (this.run >= 2) this.begin(this.before.splice(0));
      return;
    }
    this.frames.push(frame);
    if (voice) {
      this.voiced++;
      this.quiet = 0;
    } else {
      this.quiet++;
    }
    if (this.quiet >= QUIET_END) this.finish(this.frames.length);
    else if (this.frames.length >= LONGEST) {
      // Cut where it is quietest in the last two seconds, and carry on with the rest.
      let cut = this.frames.length - 1;
      for (let i = this.frames.length - 66; i < this.frames.length; i++) if (this.frames[i].level < this.frames[cut].level) cut = i;
      const rest = this.frames.slice(cut + 1);
      this.finish(cut + 1);
      this.begin(rest);
    }
  }

  private begin(frames: Frame[]) {
    this.frames = frames;
    this.voiced = frames.length;
    this.quiet = 0;
    this.run = 0;
    this.onStart(++this.id);
  }

  private finish(length: number) {
    const said = this.frames.slice(0, length);
    const enough = this.voiced >= SHORTEST;
    this.frames = [];
    this.voiced = 0;
    this.quiet = 0;
    this.onEnd(this.id, enough ? this.audio(said) : undefined);
  }
}

// Writing it down

// What Whisper tends to write for silence, music or noise, learned from subtitled videos.
const FILLER = /^(?:you|thank you|thanks|thank you(?: so much)? for watching|thanks for watching|bye|okay|so)[.!?…\s]*$/i;
const CREDITS = /amara\.org|subtitles by|subscribe to (?:my|our|the) channel|like and subscribe|نانسي قنقر|اشتركوا في القناة|زیرنویس (?:فارسی|توسط)/i;

function worth(result: Transcript) {
  const text = result.text.trim();
  if (!text || !/[\p{L}\p{N}]/u.test(text) || CREDITS.test(text)) return false;
  if (result.noSpeech > 0.6 && result.confidence < -1) return false;
  if (result.confidence < -1.5) return false;
  return !(FILLER.test(text) && (result.noSpeech > 0.2 || result.confidence < -0.6));
}

let whisper: Whisper | undefined;
let gpu = false;
let language = 'en';
let busy = false;
let cost = 0;
let lastPartial = 0;
let failures = 0;
let resampler: Resampler | undefined;
const finals: { id: number; audio: Float32Array | undefined }[] = [];
const speech = new Speech(
  id => {
    lastPartial = performance.now();
    post({ type: 'speech', id });
  },
  (id, audio) => {
    finals.push({ id, audio });
    // A device that falls behind skips old sentences rather than showing them late.
    while (finals.length > 3) post({ type: 'text', id: finals.shift()!.id, text: '', final: true });
    void pump();
  },
);

async function pump() {
  if (busy || !whisper) return;
  let job = finals.shift();
  if (job && !job.audio) {
    post({ type: 'text', id: job.id, text: '', final: true });
    void pump();
    return;
  }
  const final = !!job;
  if (!job) {
    // While someone speaks, what they said so far: often on the graphics chip, rarely on a slow processor.
    const every = cost < 600 ? Math.max(700, cost * 2) : Math.max(4000, cost * 2.5);
    if (!speech.active || performance.now() - lastPartial < every) return;
    const audio = speech.audio();
    if (audio.length < SAMPLE_RATE * 0.8) return;
    job = { id: speech.current, audio };
    lastPartial = performance.now();
  }
  busy = true;
  const started = performance.now();
  try {
    const result = await whisper.transcribe(job.audio!, language);
    cost = performance.now() - started;
    failures = 0;
    const text = worth(result) ? result.text : '';
    if (final || text) post({ type: 'text', id: job.id, text, final });
  } catch {
    if (final) post({ type: 'text', id: job.id, text: '', final: true });
    if (++failures >= 3) {
      whisper = undefined;
      post({ type: 'failed' });
    }
  } finally {
    busy = false;
    void pump();
  }
}

scope.onmessage = async ({ data }) => {
  if (data.type === 'language') {
    language = data.language;
    return;
  }
  language = data.language;
  resampler = new Resampler(data.sampleRate);
  data.audio.onmessage = ({ data: samples }: MessageEvent<Float32Array>) => {
    if (!whisper || !resampler) return;
    speech.push(resampler.push(samples));
    void pump();
  };
  try {
    gpu = data.gpu && (await supportsGpu());
    try {
      whisper = await load(gpu);
    } catch (error) {
      if (!gpu) throw error;
      gpu = false;
      whisper = await load(false);
    }
    // The first run prepares the engine (on the graphics chip it builds its programs): now, not on the first words.
    const started = performance.now();
    await whisper.transcribe(new Float32Array(SAMPLE_RATE), language);
    cost = performance.now() - started;
    post({ type: 'ready', gpu });
  } catch {
    whisper = undefined;
    post({ type: 'failed' });
  }
};
