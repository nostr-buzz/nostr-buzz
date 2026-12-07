/**
 * The shape of a recording for the audio player: loudness in a fixed number of bars, worked
 * out on the device from the audio itself (Web Audio), plus its exact length.
 */
export interface Waveform {
  peaks: number[];
  duration: number;
}

export const WAVEFORM_BARS = 42;

/** Longer files aren't decoded just to draw bars (it takes memory); they get a neutral shape. */
const MAX_DECODE_BYTES = 24 * 1024 * 1024;
const MAX_CACHE = 80;

const cache = new Map<string, Promise<Waveform>>();

type OfflineContextClass = typeof OfflineAudioContext;

function offlineContext(): OfflineAudioContext | undefined {
  const scope = globalThis as typeof globalThis & { webkitOfflineAudioContext?: OfflineContextClass };
  const Context = scope.OfflineAudioContext ?? scope.webkitOfflineAudioContext;
  return Context ? new Context(1, 1, 44_100) : undefined;
}

async function decode(src: string): Promise<Waveform> {
  const bytes = await (await fetch(src)).arrayBuffer();
  if (bytes.byteLength > MAX_DECODE_BYTES) throw new Error('Too long to draw.');
  const context = offlineContext();
  if (!context) throw new Error('Web Audio is not available.');
  const audio = await context.decodeAudioData(bytes);
  const samples = audio.getChannelData(0);
  const size = Math.max(1, Math.floor(samples.length / WAVEFORM_BARS));
  // A few thousand samples per bar are plenty for its loudness.
  const step = Math.max(1, Math.floor(size / 2000));
  const levels: number[] = [];
  for (let bar = 0; bar < WAVEFORM_BARS; bar++) {
    let sum = 0;
    let count = 0;
    for (let index = bar * size; index < Math.min(samples.length, (bar + 1) * size); index += step) {
      sum += samples[index] * samples[index];
      count++;
    }
    levels.push(Math.sqrt(sum / Math.max(1, count)));
  }
  const loudest = Math.max(...levels, 1e-6);
  return { peaks: levels.map((level) => 0.14 + 0.86 * Math.pow(level / loudest, 0.75)), duration: audio.duration };
}

/** The waveform of a blob: URL (decoded once, then reused). */
export function loadWaveform(src: string): Promise<Waveform> {
  let entry = cache.get(src);
  if (!entry) {
    entry = decode(src);
    cache.set(src, entry);
    entry.catch(() => cache.delete(src));
    if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value ?? '');
  }
  return entry;
}

/** A gentle, stable shape to show until (or instead of) the real one. */
export function placeholderPeaks(seed: string): number[] {
  let hash = 2166136261;
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return Array.from({ length: WAVEFORM_BARS }, (_, index) => {
    hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
    const noise = ((hash >>> 0) % 1000) / 1000;
    return 0.25 + 0.35 * noise + 0.15 * Math.sin(index / 3);
  });
}

/** Levels averaged into `bars` buckets. */
function bucket(levels: readonly number[], bars = WAVEFORM_BARS): number[] {
  if (!levels.length) return [];
  const out: number[] = [];
  for (let bar = 0; bar < bars; bar++) {
    const from = Math.floor((bar * levels.length) / bars);
    const to = Math.max(from + 1, Math.floor(((bar + 1) * levels.length) / bars));
    let sum = 0;
    for (let index = from; index < to; index++) sum += levels[Math.min(index, levels.length - 1)];
    out.push(sum / (to - from));
  }
  return out;
}

/**
 * A voice message's shape for its message tags, from the loudness measured while recording: whole
 * numbers from 0 to 100, as in the `waveform` field of voice messages (NIP-A0). Shaped like the
 * bars drawn from decoded files.
 */
export function encodeWaveform(levels: readonly number[]): string {
  const bars = bucket(levels);
  const loudest = Math.max(...bars, 1e-6);
  return bars.map((level) => Math.round(Math.pow(level / loudest, 0.75) * 100)).join(' ');
}

/** The shape and length a voice message carries, if both are there and make sense. */
export function decodeWaveform(waveform: string | undefined, duration: string | undefined): Waveform | undefined {
  const seconds = Number(duration);
  if (!waveform || !Number.isFinite(seconds) || seconds <= 0 || seconds > 24 * 3600) return undefined;
  const values = waveform.trim().split(/\s+/).slice(0, 1000).map(Number);
  if (values.length < 4 || values.some((value) => !Number.isFinite(value))) return undefined;
  const bars = bucket(values.map((value) => Math.min(100, Math.max(0, value))));
  const loudest = Math.max(...bars, 1e-6);
  return { peaks: bars.map((level) => 0.14 + 0.86 * (level / loudest)), duration: seconds };
}
