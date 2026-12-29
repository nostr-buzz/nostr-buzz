/**
 * What a song looks like: its loudness along the way, for the line one seeks on, and its
 * tones twenty times a second, for the bars that move with it. Worked out from the file, away
 * from the player, so the music itself is never routed through anything that could stop it.
 */
import { downloadBlob } from '@/lib/media/blobs';

export interface SongShape {
  /** 0 to 1, evenly along the song. */
  peaks: number[];
  /** `BANDS` numbers (0 to 255) per frame, low tones first. */
  frames: Uint8Array;
}

export const PEAKS = 96;
export const BANDS = 32;
export const FRAMES_PER_SECOND = 20;
const SIZE = 512;
const MAX_BYTES = 25 * 1024 * 1024;
/** Longer than this it takes too much memory to work out. */
const MAX_SECONDS = 15 * 60;
const MAX_KEPT = 8;

const pause = () => new Promise<void>((resolve) => setTimeout(resolve));

async function decode(file: Blob): Promise<AudioBuffer> {
  if (file.size > MAX_BYTES) throw new Error('Too large to draw.');
  const bytes = await file.arrayBuffer();
  // A low rate keeps a whole song small in memory. Older Safari takes no less than 22050.
  let context: OfflineAudioContext;
  try {
    context = new OfflineAudioContext(1, 1, 11_025);
  } catch {
    context = new OfflineAudioContext(1, 1, 22_050);
  }
  return context.decodeAudioData(bytes);
}

/** In-place radix-2 transform of `SIZE` values. */
function transform(re: Float32Array, im: Float32Array, cos: Float32Array, sin: Float32Array) {
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let length = 2; length <= SIZE; length <<= 1) {
    const half = length >> 1;
    const step = SIZE / length;
    for (let start = 0; start < SIZE; start += length) {
      for (let at = 0; at < half; at++) {
        const low = start + at;
        const high = low + half;
        const c = cos[at * step];
        const s = sin[at * step];
        const real = re[high] * c + im[high] * s;
        const imaginary = im[high] * c - re[high] * s;
        re[high] = re[low] - real;
        im[high] = im[low] - imaginary;
        re[low] += real;
        im[low] += imaginary;
      }
    }
  }
}

async function measure(audio: AudioBuffer): Promise<SongShape> {
  if (audio.duration > MAX_SECONDS) throw new Error('Too long to draw.');
  const samples = audio.getChannelData(0);
  const rate = audio.sampleRate;

  const per = Math.max(1, Math.floor(samples.length / PEAKS));
  const levels = Array.from({ length: PEAKS }, (_, bar) => {
    let sum = 0;
    let count = 0;
    for (let at = bar * per; at < (bar + 1) * per && at < samples.length; at += 4) {
      sum += samples[at] * samples[at];
      count++;
    }
    return Math.sqrt(sum / Math.max(1, count));
  });
  const loudest = Math.max(...levels, 1e-6);
  const peaks = levels.map((level) => 0.1 + 0.9 * Math.pow(level / loudest, 1.2));

  const cos = Float32Array.from({ length: SIZE / 2 }, (_, at) => Math.cos((2 * Math.PI * at) / SIZE));
  const sin = Float32Array.from({ length: SIZE / 2 }, (_, at) => Math.sin((2 * Math.PI * at) / SIZE));
  const edge = Float32Array.from({ length: SIZE }, (_, at) => 0.5 - 0.5 * Math.cos((2 * Math.PI * at) / (SIZE - 1)));
  // Bands grow wider upwards, as the ear hears them, from about 40 Hz to 5 kHz.
  const bin = (hertz: number) => (hertz * SIZE) / rate;
  const top = Math.min(5000, rate / 2 - 1);
  const edges = Array.from({ length: BANDS + 1 }, (_, band) => bin(40 * Math.pow(top / 40, band / BANDS)));
  const hop = rate / FRAMES_PER_SECOND;
  const count = Math.floor(Math.max(0, samples.length - SIZE) / hop);
  const frames = new Uint8Array(count * BANDS);
  const re = new Float32Array(SIZE);
  const im = new Float32Array(SIZE);
  for (let frame = 0; frame < count; frame++) {
    const start = Math.floor(frame * hop);
    for (let at = 0; at < SIZE; at++) re[at] = samples[start + at] * edge[at];
    im.fill(0);
    transform(re, im, cos, sin);
    for (let band = 0; band < BANDS; band++) {
      const from = Math.max(1, Math.floor(edges[band]));
      const to = Math.max(from + 1, Math.ceil(edges[band + 1]));
      let most = 0;
      for (let at = from; at < to; at++) most = Math.max(most, re[at] * re[at] + im[at] * im[at]);
      // High tones are weaker in every recording: lifted a little to be seen.
      const decibels = 10 * Math.log10(most + 1e-9) + band * 0.45;
      frames[frame * BANDS + band] = Math.max(0, Math.min(255, ((decibels + 12) / 50) * 255));
    }
    // The page stays smooth while a long song is worked out.
    if (frame % 200 === 199) await pause();
  }
  return { peaks, frames };
}

const kept = new Map<string, Promise<SongShape>>();

/** The shape of a song; fails for one that is too long, too large or closed to other sites. */
export function songShape(key: string, file: Blob | string): Promise<SongShape> {
  let shape = kept.get(key);
  if (!shape) {
    shape = (async () => measure(await decode(typeof file === 'string' ? await downloadBlob(file, 'audio') : file)))();
    kept.set(key, shape);
    shape.catch(() => undefined);
    if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value ?? '');
  }
  return shape;
}
