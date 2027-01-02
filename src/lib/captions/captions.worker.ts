import gpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import cpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { CAPTION_LANGUAGE_CODES } from './codes';
import { SAMPLE_RATE } from './features';
import { BEST_MODEL, CPU_MODEL, GPU_MODEL, isPage, MODEL_CACHE, modelFiles, VOICE_MODEL } from './models';
import { VOICE_FRAME, VoiceDetector } from './voice';
import { Whisper, type GenerationConfig, type Transcript } from './whisper';

/**
 * Speech to text off the page's thread, for live captions and for recordings such as voice messages.
 * Live: takes the call's incoming sound, finds where people speak, and writes down each sentence with
 * Whisper as it is said (often, on the graphics chip) and once more when it ends. A recording is
 * written down piece by piece. Nothing leaves the device; the models come from nostr.buzz and stay cached.
 */

/** A language code, or 'auto' to find out which one is spoken. */
type Spoken = string;

export type CaptionsRequest =
  | { type: 'start'; language: Spoken; sampleRate: number; audio: MessagePort; gpu: boolean }
  | { type: 'language'; language: Spoken }
  /** 16 kHz mono sound, written down once. */
  | { type: 'file'; id: number; audio: Float32Array; language: Spoken; gpu: boolean; best?: boolean }
  /** Fetches and starts the best model, ahead of dictation. */
  | { type: 'prepare' }
  /** The person's own voice, with the best model. Every word counts here: nothing is skipped to keep up. */
  | { type: 'dictate'; language: Spoken; likely: string[]; sampleRate: number; audio: MessagePort }
  /** No more sound comes: writes down the rest, then says 'finished'. */
  | { type: 'finish' }
  /** Drops what is not written down yet. */
  | { type: 'discard' };

export type CaptionsEvent =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; gpu: boolean }
  /** Someone started speaking: what follows with this id is what they say. */
  | { type: 'speech'; id: number }
  | { type: 'text'; id: number; text: string; final: boolean; language: string }
  | { type: 'failed' }
  /** All that was dictated is written down. */
  | { type: 'finished' }
  /** A recording written down; `text` is null when it could not be. */
  | { type: 'file'; id: number; text: string | null; language: string };

interface WorkerScope {
  postMessage(message: CaptionsEvent): void;
  onmessage: ((event: MessageEvent<CaptionsRequest>) => void) | null;
}
const scope = self as unknown as WorkerScope;
const post = (event: CaptionsEvent) => scope.postMessage(event);

// Download

/** The model's files, from the cache or else fetched (and kept), with the progress as they come. */
async function download(urls: string[], total: number, unseen = false): Promise<ArrayBuffer[]> {
  const cache = await caches.open(MODEL_CACHE).catch(() => undefined);
  if (cache) {
    // Files of models no longer used: each is tens of megabytes.
    const keep = new Set([...Object.values(modelFiles(GPU_MODEL)), ...Object.values(modelFiles(CPU_MODEL)), ...Object.values(modelFiles(BEST_MODEL)), VOICE_MODEL.url].map(url => new URL(url, location.href).href));
    for (const request of await cache.keys().catch(() => [])) if (!keep.has(request.url)) await cache.delete(request).catch(() => false);
  }
  let loaded = 0;
  let reported = 0;
  const report = (force = false) => {
    if (unseen || (!force && performance.now() - reported < 250)) return;
    reported = performance.now();
    post({ type: 'progress', loaded: Math.min(loaded, total), total });
  };
  const files: ArrayBuffer[] = [];
  for (const url of urls) {
    const hit = await cache?.match(url).catch(() => undefined);
    if (hit && !isPage(hit)) {
      const buffer = await hit.arrayBuffer();
      loaded += buffer.byteLength;
      report();
      files.push(buffer);
      continue;
    }
    const response = await fetch(url);
    if (!response.ok || !response.body || isPage(response)) throw new Error(`Could not fetch ${url}: ${response.status}`);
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
  // Cut short or not what was published: kept, it would fail every time.
  if (loaded !== total) {
    for (const url of urls) await cache?.delete(url).catch(() => false);
    throw new Error('Not the whole model');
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

async function load(gpu: boolean, best = false): Promise<Whisper> {
  const model = best ? BEST_MODEL : gpu ? GPU_MODEL : CPU_MODEL;
  const ort = gpu ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm');
  ort.env.wasm.wasmPaths = { wasm: gpu ? gpuWasm : cpuWasm };
  ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'error';
  const urls = modelFiles(model);
  const [encoder, decoder, generation, vocab] = await download([urls.encoder, urls.decoder, urls.generation, urls.vocab], model.bytes);
  return Whisper.load(ort, { encoder, decoder, generation: json<GenerationConfig>(generation), vocab: json<Record<string, number>>(vocab) }, gpu);
}

let ears: Promise<VoiceDetector> | undefined;

/** What tells voices from other sounds. In an engine of its own: one engine can't run two models at once. */
function ear() {
  ears ??= (async () => {
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.wasmPaths = { wasm: cpuWasm };
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.logLevel = 'error';
    const [model] = await download([VOICE_MODEL.url], VOICE_MODEL.bytes, true);
    return VoiceDetector.load(ort, model);
  })();
  ears.catch(() => { ears = undefined; });
  return ears;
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

const loudness = (audio: Float32Array, from = 0, to = audio.length) => {
  let energy = 0;
  for (let i = from; i < to; i++) energy += audio[i] * audio[i];
  return Math.sqrt(energy / Math.max(1, to - from));
};

const FRAME = 480; // 30 ms
const PRE_ROLL = 10; // kept from before the voice starts
interface Limits {
  /** In frames: this long without voice ends a sentence. */
  quiet: number;
  /** A sentence this long is cut at its quietest point. */
  longest: number;
  /** Less voice than this is a cough or a click. */
  shortest: number;
}
const LIVE: Limits = { quiet: 20, longest: 400, shortest: 15 }; // 600 ms, 12 s, 450 ms
// People stop to think while they dictate, and a whole sentence is written better than its halves.
// Its frames are VOICE_FRAME long.
const DICTATED: Limits = { quiet: 28, longest: 750, shortest: 5 }; // 900 ms, 24 s, 160 ms
const TAIL = 8; // frames kept after the last voice: what follows is only the room
const SURE = 0.5; // this likely a voice starts a sentence
const MAYBE = 0.3; // and this likely keeps it going

const CLEAR = 0.85; // half of the voice at least this likely: surely a person

/** `voice` is how likely it is one, 0 where there is none. */
interface Frame { samples: Float32Array; level: number; voice: number }

let speeches = 0;

class Speech {
  private floor = 0.002;
  private before: Frame[] = [];
  private frames: Frame[] = [];
  private voiced = 0;
  private quiet = 0;
  private run = 0;
  private id = 0;
  private pending = new Float32Array(0);

  constructor(
    private readonly limits: Limits,
    private readonly onStart: (id: number) => void,
    private readonly onEnd: (id: number, audio: Float32Array | undefined, clear: boolean) => void,
  ) {}

  /** The sound is over: what was being said ends here. */
  end() {
    if (this.active) this.finish(this.frames.length);
  }

  get active() {
    return this.frames.length > 0;
  }

  get current() {
    return this.id;
  }

  /** What has been said so far in the sentence under way. */
  audio(frames = this.frames): Float32Array {
    const size = frames[0]?.samples.length ?? 0;
    const out = new Float32Array(frames.length * size);
    frames.forEach((frame, i) => out.set(frame.samples, i * size));
    return out;
  }

  /** Whether it is surely a person, and not something that only sounds a little like one. */
  clear(frames = this.frames) {
    const voices = frames.map(frame => frame.voice).filter(voice => voice > 0).sort((a, b) => a - b);
    return voices.length > 0 && voices[voices.length >> 1] >= CLEAR;
  }

  /** Sound in which anything louder than the background counts as voice. */
  push(input: Float32Array) {
    const joined = new Float32Array(this.pending.length + input.length);
    joined.set(this.pending);
    joined.set(input, this.pending.length);
    let at = 0;
    for (; at + FRAME <= joined.length; at += FRAME) {
      const samples = joined.slice(at, at + FRAME);
      this.add(samples, this.aboveFloor(loudness(samples)) ? 1 : 0);
    }
    this.pending = joined.slice(at);
  }

  /** One frame, and how likely there is a voice in it: 0 for none. */
  add(samples: Float32Array, voice: number) {
    const frame = { samples, level: loudness(samples), voice };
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
    if (this.quiet >= this.limits.quiet) this.finish(this.frames.length);
    else if (this.frames.length >= this.limits.longest) {
      // Cut where it is quietest in the last two seconds, and carry on with the rest.
      let cut = this.frames.length - 1;
      for (let i = this.frames.length - 66; i < this.frames.length; i++) if (this.frames[i].level < this.frames[cut].level) cut = i;
      const rest = this.frames.slice(cut + 1);
      this.finish(cut + 1);
      this.begin(rest);
    }
  }

  private aboveFloor(level: number) {
    // The background's level follows quiet moments quickly and loud ones slowly.
    this.floor = level < this.floor ? this.floor * 0.9 + level * 0.1 : Math.min(this.floor * 1.0005, 0.05);
    return level > Math.max(this.floor * 3, 0.004);
  }

  private begin(frames: Frame[]) {
    this.frames = frames;
    this.voiced = frames.filter(frame => frame.voice > 0).length;
    this.quiet = 0;
    this.run = 0;
    this.id = ++speeches;
    this.onStart(this.id);
  }

  private finish(length: number) {
    const said = this.frames.slice(0, Math.min(length, this.frames.findLastIndex(frame => frame.voice > 0) + 1 + TAIL));
    const enough = this.voiced >= this.limits.shortest;
    this.frames = [];
    this.voiced = 0;
    this.quiet = 0;
    this.onEnd(this.id, enough ? this.audio(said) : undefined, this.clear(said));
  }
}

// Writing it down

// What Whisper tends to write for silence, music or noise, learned from subtitled videos.
const FILLER = /^(?:you|thank you|thanks|thank you(?: so much)? for watching|thanks for watching|bye|okay|so)[.!?…\s]*$/i;
const CREDITS = /PYM JBZ|amara\.org|subtitles by|subscribe to (?:my|our|the) channel|like and subscribe|نانسي قنقر|اشتركوا في القناة|زیرنویس (?:فارسی|توسط)/i;

/** The same few words over and over: what Whisper falls into when nobody speaks. */
const loops = (text: string) => /(?:^|\s)(\S+(?:\s+\S+){1,4})(?:\s+\1){2,}(?=\s|$)/u.test(text) || /(?:^|\s)(\S+)(?:\s+\1){5,}(?=\s|$)/u.test(text);

function worth(result: Transcript) {
  const text = result.text.trim();
  if (!text || !/[\p{L}\p{N}]/u.test(text) || CREDITS.test(text)) return false;
  if (result.noSpeech > 0.6 && result.confidence < -1) return false;
  if (result.confidence < -1.5) return false;
  if (loops(text)) return false;
  return !(FILLER.test(text) && (result.noSpeech > 0.2 || result.confidence < -0.6));
}

/** Real speech fits its language far better than this, and birds, insects or coughs far worse. */
const FITS = 0.01;

/** What the person said, in the language they chose. When it is clearly another one they use, in that one. */
async function dictated(whisper: Whisper, audio: Float32Array, clear: boolean, likely: string[]): Promise<Transcript> {
  const result = await whisper.transcribe(audio, { ...options(language, true), likely });
  if (language === 'auto' || (result.heard[result.language] ?? 0) >= FITS) return result;
  const other = likely.find(code => result.heard[code] > 0.8);
  if (other) return whisper.transcribe(audio, { language: other });
  // A single short word may not sound like any language in particular.
  return clear ? result : { ...result, text: '' };
}

// The engine, loaded once for whatever asks first.
let engine: Promise<{ whisper: Whisper; gpu: boolean }> | undefined;
let cost = 0;

function ensure(wanted: boolean, best = false) {
  engine ??= (async () => {
    let gpu = (wanted || best) && (await supportsGpu());
    if (best && !gpu) throw new Error('No graphics chip');
    let whisper: Whisper;
    try {
      whisper = await load(gpu, best);
    } catch (error) {
      if (!gpu || best) throw error;
      gpu = false;
      whisper = await load(false);
    }
    // The first run prepares the engine (on the graphics chip it builds its programs): now, not on the first words.
    const started = performance.now();
    await whisper.transcribe(new Float32Array(SAMPLE_RATE), { language: 'en' });
    cost = performance.now() - started;
    return { whisper, gpu };
  })();
  engine.catch(() => { engine = undefined; });
  return engine;
}

/** The small models tell only the languages they write well apart; the best one hears all of Whisper's. */
const options = (spoken: Spoken, best = false) => ({ language: spoken === 'auto' ? undefined : spoken, languages: best ? undefined : CAPTION_LANGUAGE_CODES });

// Live

let whisper: Whisper | undefined;
let language: Spoken = 'en';
let busy = false;
let lastPartial = 0;
let failures = 0;
let resampler: Resampler | undefined;
const finals: { id: number; audio: Float32Array | undefined; clear: boolean }[] = [];
/** While the person dictates: the languages they use. */
let dictating: { likely: string[]; ending: boolean } | undefined;
/** Counts up with each start, so a sentence of an earlier one is not reported into the next. */
let run = 0;
/** The dictated sound so far, told apart in order. */
let hearing: Promise<void> = Promise.resolve();

const listen = (limits: Limits, skip: boolean) => new Speech(
  limits,
  id => {
    lastPartial = performance.now();
    post({ type: 'speech', id });
  },
  (id, audio, clear) => {
    finals.push({ id, audio, clear });
    // A device that falls behind skips old sentences rather than showing them late.
    while (skip && finals.length > 3) post({ type: 'text', id: finals.shift()!.id, text: '', final: true, language: '' });
    void pump();
  },
);
let speech = listen(LIVE, true);

async function pump() {
  if (busy || !whisper) return;
  let job = finals.shift();
  if (job && !job.audio) {
    post({ type: 'text', id: job.id, text: '', final: true, language: '' });
    void pump();
    return;
  }
  const final = !!job;
  if (!job && dictating?.ending) {
    dictating = undefined;
    post({ type: 'finished' });
    return;
  }
  if (!job) {
    // While someone speaks, what they said so far: often on the graphics chip, rarely on a slow processor.
    const every = cost < 600 ? Math.max(700, cost * 2) : Math.max(4000, cost * 2.5);
    if (!speech.active || performance.now() - lastPartial < every) return;
    const audio = speech.audio();
    if (audio.length < SAMPLE_RATE * 0.8) return;
    job = { id: speech.current, audio, clear: speech.clear() };
    lastPartial = performance.now();
  }
  busy = true;
  const started = performance.now();
  const mine = run;
  try {
    const result = dictating ? await dictated(whisper, job.audio!, job.clear, dictating.likely) : await whisper.transcribe(job.audio!, options(language));
    cost = performance.now() - started;
    failures = 0;
    if (mine !== run) return;
    const text = worth(result) ? result.text : '';
    if (final || text) post({ type: 'text', id: job.id, text, final, language: result.language });
  } catch {
    if (mine !== run) return;
    if (final) post({ type: 'text', id: job.id, text: '', final: true, language: '' });
    if (++failures >= 3) {
      whisper = undefined;
      post({ type: 'failed' });
    }
  } finally {
    busy = false;
    void pump();
  }
}

async function live(data: Extract<CaptionsRequest, { type: 'start' }>) {
  language = data.language;
  resampler = new Resampler(data.sampleRate);
  data.audio.onmessage = ({ data: samples }: MessageEvent<Float32Array>) => {
    if (!whisper || !resampler) return;
    speech.push(resampler.push(samples));
    void pump();
  };
  try {
    const ready = await ensure(data.gpu);
    whisper = ready.whisper;
    post({ type: 'ready', gpu: ready.gpu });
  } catch {
    whisper = undefined;
    post({ type: 'failed' });
  }
}

async function dictate(data: Extract<CaptionsRequest, { type: 'dictate' }>) {
  language = data.language;
  dictating = { likely: data.likely, ending: false };
  const mine = ++run;
  finals.length = 0;
  failures = 0;
  speech = listen(DICTATED, false);
  const rate = new Resampler(data.sampleRate);
  let rest = new Float32Array(0);
  // Words said while the models are still starting are kept, and written down once they are there.
  const detector = ear();
  hearing = hearing.then(async () => (await detector).reset()).catch(() => undefined);
  data.audio.onmessage = ({ data: samples }: MessageEvent<Float32Array>) => {
    if (mine !== run || dictating?.ending) return;
    const more = rate.push(samples);
    hearing = hearing.then(async () => {
      if (mine !== run) return;
      const found = await detector;
      const joined = new Float32Array(rest.length + more.length);
      joined.set(rest);
      joined.set(more, rest.length);
      let at = 0;
      for (; at + VOICE_FRAME <= joined.length; at += VOICE_FRAME) {
        const frame = joined.slice(at, at + VOICE_FRAME);
        const likely = await found.hear(frame);
        if (mine !== run) return;
        speech.add(frame, likely >= (speech.active ? MAYBE : SURE) ? likely : 0);
      }
      rest = joined.slice(at);
      void pump();
    }).catch(() => undefined);
  };
  try {
    const [ready] = await Promise.all([ensure(true, true), detector]);
    if (mine !== run) return;
    whisper = ready.whisper;
    post({ type: 'ready', gpu: true });
    void pump();
  } catch {
    if (mine === run) post({ type: 'failed' });
  }
}

// A recording

/** Pieces of at most 29 seconds, cut at the quietest moment of their last six. */
function pieces(audio: Float32Array): Float32Array[] {
  const longest = SAMPLE_RATE * 29;
  const out: Float32Array[] = [];
  let at = 0;
  while (audio.length - at > longest) {
    let cut = at + longest;
    let quietest = Infinity;
    for (let frame = at + longest - SAMPLE_RATE * 6; frame + FRAME <= at + longest; frame += FRAME) {
      const level = loudness(audio, frame, frame + FRAME);
      if (level < quietest) {
        quietest = level;
        cut = frame + FRAME / 2;
      }
    }
    out.push(audio.subarray(at, cut));
    at = cut;
  }
  out.push(audio.subarray(at));
  return out;
}

async function file({ id, audio, language: wanted, gpu, best }: Extract<CaptionsRequest, { type: 'file' }>) {
  try {
    const { whisper } = await ensure(gpu, best);
    let spoken = wanted;
    const said: string[] = [];
    for (const piece of pieces(audio)) {
      if (piece.length < SAMPLE_RATE / 2 || loudness(piece) < 0.002) continue;
      const result = await whisper.transcribe(piece, options(spoken, best));
      // The rest is taken to be in the language the first piece was in.
      if (spoken === 'auto') spoken = result.language;
      if (worth(result)) said.push(result.text.trim());
    }
    post({ type: 'file', id, text: said.join(' '), language: spoken === 'auto' ? '' : spoken });
  } catch {
    post({ type: 'file', id, text: null, language: '' });
  }
}

let files = Promise.resolve();

scope.onmessage = ({ data }) => {
  if (data.type === 'language') {
    language = data.language;
  } else if (data.type === 'start') {
    void live(data);
  } else if (data.type === 'prepare') {
    Promise.all([ensure(true, true), ear()]).then(() => post({ type: 'ready', gpu: true }), () => post({ type: 'failed' }));
  } else if (data.type === 'dictate') {
    void dictate(data);
  } else if (data.type === 'finish') {
    if (!dictating) return;
    const mine = run;
    // What the microphone already sent is heard first.
    void hearing.then(() => {
      if (mine !== run || !dictating) return;
      speech.end();
      dictating.ending = true;
      void pump();
    });
  } else if (data.type === 'discard') {
    run++;
    finals.length = 0;
    dictating = undefined;
    speech = listen(DICTATED, false);
  } else {
    files = files.then(() => file(data));
  }
};
