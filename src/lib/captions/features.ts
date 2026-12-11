/**
 * Whisper's input: a log-mel spectrogram of 30 seconds of 16 kHz audio, 80 bands by 3000 frames,
 * made the way OpenAI's and Hugging Face's feature extractors make it (a 400-sample Hann window,
 * 160-sample hop, Slaney mel scale, log10, clamped to 8 below the loudest, scaled to about -1..1).
 */

export const SAMPLE_RATE = 16_000;
export const CHUNK_SAMPLES = SAMPLE_RATE * 30;
const N_FFT = 400;
const HOP = 160;
const FRAMES = CHUNK_SAMPLES / HOP;
const BINS = N_FFT / 2 + 1;

const WINDOW = Float64Array.from({ length: N_FFT }, (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N_FFT));
const TWIDDLE_RE = Float64Array.from({ length: N_FFT }, (_, k) => Math.cos((2 * Math.PI * k) / N_FFT));
const TWIDDLE_IM = Float64Array.from({ length: N_FFT }, (_, k) => -Math.sin((2 * Math.PI * k) / N_FFT));

/** A mixed-radix FFT for 400 = 2^4 * 5^2 points of real `input` (every `stride`th sample from `offset`), into `outRe`/`outIm` at `at`. */
function fft(input: Float64Array, offset: number, stride: number, n: number, outRe: Float64Array, outIm: Float64Array, at: number) {
  if (n === 1) {
    outRe[at] = input[offset];
    outIm[at] = 0;
    return;
  }
  const radix = n % 2 === 0 ? 2 : n % 5 === 0 ? 5 : n;
  const m = n / radix;
  for (let r = 0; r < radix; r++) fft(input, offset + stride * r, stride * radix, m, outRe, outIm, at + r * m);
  const step = N_FFT / n;
  const re = new Float64Array(radix);
  const im = new Float64Array(radix);
  for (let k = 0; k < m; k++) {
    for (let r = 0; r < radix; r++) {
      const w = (r * k * step) % N_FFT;
      const xr = outRe[at + r * m + k];
      const xi = outIm[at + r * m + k];
      re[r] = xr * TWIDDLE_RE[w] - xi * TWIDDLE_IM[w];
      im[r] = xr * TWIDDLE_IM[w] + xi * TWIDDLE_RE[w];
    }
    for (let q = 0; q < radix; q++) {
      let sumRe = 0;
      let sumIm = 0;
      for (let r = 0; r < radix; r++) {
        const w = (((r * q) % radix) * m * step) % N_FFT;
        sumRe += re[r] * TWIDDLE_RE[w] - im[r] * TWIDDLE_IM[w];
        sumIm += re[r] * TWIDDLE_IM[w] + im[r] * TWIDDLE_RE[w];
      }
      outRe[at + q * m + k] = sumRe;
      outIm[at + q * m + k] = sumIm;
    }
  }
}

/** Triangular filters on the Slaney mel scale with Slaney area normalization, as librosa makes them. */
function melFilters(bands: number): Float64Array[] {
  const logStep = 27 / Math.log(6.4);
  const toMel = (hz: number) => (hz < 1000 ? (3 * hz) / 200 : 15 + Math.log(hz / 1000) * logStep);
  const toHz = (mel: number) => (mel < 15 ? (200 * mel) / 3 : 1000 * Math.exp((mel - 15) / logStep));
  const top = toMel(SAMPLE_RATE / 2);
  const edges = Array.from({ length: bands + 2 }, (_, i) => toHz((top * i) / (bands + 1)));
  return Array.from({ length: bands }, (_, band) => {
    const filter = new Float64Array(BINS);
    const norm = 2 / (edges[band + 2] - edges[band]);
    for (let bin = 0; bin < BINS; bin++) {
      const hz = (bin * SAMPLE_RATE) / N_FFT;
      const rising = (hz - edges[band]) / (edges[band + 1] - edges[band]);
      const falling = (edges[band + 2] - hz) / (edges[band + 2] - edges[band + 1]);
      filter[bin] = Math.max(0, Math.min(rising, falling)) * norm;
    }
    return filter;
  });
}

const filters = new Map<number, Float64Array[]>();

/** The features for up to 30 seconds of 16 kHz mono audio, laid out [bands][3000]. */
export function logMel(audio: Float32Array, bands = 80): Float32Array {
  let bank = filters.get(bands);
  if (!bank) filters.set(bands, (bank = melFilters(bands)));
  const length = Math.min(audio.length, CHUNK_SAMPLES);
  // Past the audio there are only zeros, whose frames have no energy: those are skipped.
  const busy = Math.min(FRAMES, Math.ceil((length + N_FFT / 2) / HOP) + 1);
  const logs = new Float32Array(bands * FRAMES).fill(-10);
  const frame = new Float64Array(N_FFT);
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const power = new Float64Array(BINS);
  // The 30 seconds, zero-padded, then reflected by half a window at each end (centered frames).
  const sample = (i: number) => {
    const j = i < 0 ? -i : i >= CHUNK_SAMPLES ? 2 * (CHUNK_SAMPLES - 1) - i : i;
    return j < length ? audio[j] : 0;
  };
  let loudest = -Infinity;
  for (let t = 0; t < busy; t++) {
    const start = t * HOP - N_FFT / 2;
    for (let n = 0; n < N_FFT; n++) frame[n] = sample(start + n) * WINDOW[n];
    fft(frame, 0, 1, N_FFT, re, im, 0);
    for (let bin = 0; bin < BINS; bin++) power[bin] = re[bin] * re[bin] + im[bin] * im[bin];
    for (let band = 0; band < bands; band++) {
      const filter = bank[band];
      let energy = 0;
      for (let bin = 0; bin < BINS; bin++) energy += filter[bin] * power[bin];
      const value = Math.log10(Math.max(energy, 1e-10));
      logs[band * FRAMES + t] = value;
      if (value > loudest) loudest = value;
    }
  }
  const floor = Math.max(loudest, -10) - 8;
  for (let i = 0; i < logs.length; i++) logs[i] = (Math.max(logs[i], floor) + 4) / 4;
  return logs;
}
