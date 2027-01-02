import type * as Ort from 'onnxruntime-web';
import { logMel, SAMPLE_RATE } from './features';
import { WhisperTokens } from './tokens';

/**
 * Speech to text with OpenAI's Whisper (MIT), exported to ONNX by Hugging Face's onnx-community, run
 * with ONNX Runtime Web on the graphics chip (WebGPU) or the processor. The decoder goes one token at
 * a time with its key/value cache, which stays on the graphics chip there. Greedy, no timestamps.
 */

type OrtModule = typeof Ort;

/** The parts of the model's generation_config.json used here. */
export interface GenerationConfig {
  decoder_start_token_id: number;
  eos_token_id: number;
  no_timestamps_token_id: number;
  lang_to_id: Record<string, number>;
  task_to_id: Record<string, number>;
  suppress_tokens: number[];
  begin_suppress_tokens: number[];
}

export interface Transcript {
  text: string;
  /** The language it was written in: the one asked for, or the one heard. */
  language: string;
  /** How sure the model is that there was no speech at all (0..1). */
  noSpeech: number;
  /** How much it sounds like each language, 1 in all. Birds or an engine are next to nothing in most of them. */
  heard: Record<string, number>;
  /** The average log-probability of the tokens it chose. */
  confidence: number;
}

export interface WhisperFiles {
  encoder: ArrayBuffer;
  decoder: ArrayBuffer;
  generation: GenerationConfig;
  vocab: Record<string, number>;
}

/** Returns how many tokens at the end repeat what came just before them, as in a stuck loop. */
function loop(ids: readonly number[]): number {
  for (let size = 1; size <= 8; size++) {
    const times = size === 1 ? 6 : 3;
    if (ids.length < size * times) continue;
    let repeated = true;
    for (let copy = 1; copy < times && repeated; copy++) {
      for (let j = 0; j < size; j++) {
        if (ids[ids.length - 1 - j] !== ids[ids.length - 1 - j - copy * size]) {
          repeated = false;
          break;
        }
      }
    }
    if (repeated) return size * (times - 1);
  }
  return 0;
}

function logSoftmaxAt(row: Float32Array, id: number) {
  let max = -Infinity;
  for (let i = 0; i < row.length; i++) if (row[i] > max) max = row[i];
  let sum = 0;
  for (let i = 0; i < row.length; i++) sum += Math.exp(row[i] - max);
  return row[id] - max - Math.log(sum);
}

export class Whisper {
  private readonly blocked: Uint8Array;
  private readonly tokens: WhisperTokens;
  private readonly pastNames: string[];
  private readonly heads: number;
  private readonly headSize: number;
  /** How many bands of sound the model hears: 80, or 128 from large-v3 on. */
  private readonly bands: number;

  private constructor(
    private readonly ort: OrtModule,
    private readonly encoder: Ort.InferenceSession,
    private readonly decoder: Ort.InferenceSession,
    private readonly config: GenerationConfig,
    vocab: Record<string, number>,
    private readonly vocabSize: number,
  ) {
    this.tokens = new WhisperTokens(vocab, config.eos_token_id);
    // Everything after end-of-text is a control token or a timestamp: never text.
    this.blocked = new Uint8Array(vocabSize);
    for (let id = config.eos_token_id + 1; id < vocabSize; id++) this.blocked[id] = 1;
    for (const id of config.suppress_tokens) this.blocked[id] = 1;
    this.pastNames = decoder.inputNames.filter(name => name.startsWith('past_key_values.'));
    const shape = decoder.inputMetadata.find(meta => meta.name === this.pastNames[0]);
    const dims = shape?.isTensor ? shape.shape : [];
    this.heads = typeof dims[1] === 'number' ? dims[1] : 0;
    this.headSize = typeof dims[3] === 'number' ? dims[3] : 0;
    if (!this.heads || !this.headSize) throw new Error('Unexpected decoder');
    const sound = encoder.inputMetadata[0];
    this.bands = sound?.isTensor && typeof sound.shape[1] === 'number' ? sound.shape[1] : 80;
  }

  static async load(ort: OrtModule, files: WhisperFiles, gpu: boolean): Promise<Whisper> {
    // On the graphics chip, what one step hands the next stays there: only the scores are read back.
    const options = {
      graphOptimizationLevel: 'all', executionProviders: [gpu ? 'webgpu' : 'wasm'], preferredOutputLocation: gpu ? 'gpu-buffer' : 'cpu',
    } as const;
    const encoder = await ort.InferenceSession.create(new Uint8Array(files.encoder), options);
    try {
      const decoder = await ort.InferenceSession.create(new Uint8Array(files.decoder), options);
      const logits = decoder.outputMetadata.find(meta => meta.name === 'logits');
      const size = logits?.isTensor ? logits.shape[2] : undefined;
      return new Whisper(ort, encoder, decoder, files.generation, files.vocab, typeof size === 'number' ? size : Object.keys(files.vocab).length);
    } catch (error) {
      await encoder.release();
      throw error;
    }
  }

  /** Whether Whisper knows this language code, such as 'en' or 'fa'. */
  knows(language: string) {
    return `<|${language}|>` in this.config.lang_to_id;
  }

  /**
   * Writes down up to 30 seconds of 16 kHz mono speech. Without a `language` it finds out which
   * one is spoken (among `languages`, if given), leaning towards the `likely` ones.
   */
  async transcribe(audio: Float32Array, { language, languages, likely }: { language?: string; languages?: readonly string[]; likely?: readonly string[] } = {}): Promise<Transcript> {
    const { Tensor } = this.ort;
    const config = this.config;
    const encoded = await this.encoder.run({ [this.encoder.inputNames[0]]: new Tensor('float32', logMel(audio, this.bands), [1, this.bands, 3000]) });
    const hidden = encoded[this.encoder.outputNames[0]];
    let spoken = language && this.knows(language) ? language : undefined;
    const prompt = (code: string) => [config.decoder_start_token_id, config.lang_to_id[`<|${code}|>`], config.task_to_id.transcribe, config.no_timestamps_token_id];
    const empty = new Float32Array(0);
    const start = (): Record<string, Ort.Tensor> => Object.fromEntries(this.pastNames.map(name => [name, new Tensor('float32', empty, [1, this.heads, 0, this.headSize])]));
    let past = start();
    let cached = false;
    // Without a language, the first step only listens for which one it is.
    let input = spoken ? prompt(spoken) : [config.decoder_start_token_id];
    const chosen: number[] = [];
    let logSum = 0;
    let noSpeech = 0;
    let heard: Record<string, number> | undefined;
    // Speech runs about three words a second: room for twice that, and never a runaway.
    const limit = Math.min(200, Math.ceil((audio.length / SAMPLE_RATE) * 8) + 12);
    try {
      for (let step = 0; step < limit; step++) {
        const result = await this.decoder.run({
          input_ids: new Tensor('int64', BigInt64Array.from(input, id => BigInt(id)), [1, input.length]),
          encoder_hidden_states: hidden,
          use_cache_branch: new Tensor('bool', new Uint8Array([cached ? 1 : 0]), [1]),
          ...past,
        });
        // The cross-attention cache comes from the first step only: with the cache in use, the merged
        // decoder's encoder outputs are placeholders. Whatever is replaced is let go at once.
        const next: Record<string, Ort.Tensor> = {};
        for (const name of this.pastNames) {
          const fresh = result[name.replace('past_key_values', 'present')];
          if (cached && name.includes('.encoder.')) {
            next[name] = past[name];
            fresh.dispose();
          } else {
            next[name] = fresh;
            past[name].dispose();
          }
        }
        past = next;
        cached = true;
        const all = (await result.logits.getData(true)) as Float32Array;
        const width = this.vocabSize;
        // After the start token the model says either the language or "no speech".
        heard ??= this.shares(all.subarray(0, width));
        if (step === 0) noSpeech = Math.exp(logSoftmaxAt(all.subarray(0, width), config.no_timestamps_token_id - 1));
        if (!spoken) {
          spoken = this.likeliest(all.subarray(0, width), languages, likely);
          // Then from the start again, written in that language from its first word.
          for (const tensor of Object.values(past)) tensor.dispose();
          past = start();
          cached = false;
          input = prompt(spoken);
          continue;
        }
        const row = all.subarray((input.length - 1) * width, input.length * width);
        let best = -1;
        let bestScore = -Infinity;
        for (let id = 0; id < width; id++) {
          const score = row[id];
          if (score <= bestScore || this.blocked[id]) continue;
          if (!chosen.length && config.begin_suppress_tokens.includes(id)) continue;
          best = id;
          bestScore = score;
        }
        if (best < 0 || best === config.eos_token_id) break;
        logSum += logSoftmaxAt(row, best);
        chosen.push(best);
        const repeated = loop(chosen);
        if (repeated) {
          chosen.length -= repeated;
          break;
        }
        input = [best];
      }
    } finally {
      for (const tensor of Object.values(past)) tensor.dispose();
      hidden.dispose();
    }
    return { text: this.tokens.decode(chosen), language: spoken ?? 'en', noSpeech, heard: heard ?? {}, confidence: chosen.length ? logSum / chosen.length : -Infinity };
  }

  /** What the scores after the start token say about each language. */
  private shares(row: Float32Array): Record<string, number> {
    const known = Object.entries(this.config.lang_to_id);
    const max = Math.max(...known.map(([, id]) => row[id]));
    const sum = known.reduce((total, [, id]) => total + Math.exp(row[id] - max), 0);
    return Object.fromEntries(known.map(([token, id]) => [token.slice(2, -2), Math.exp(row[id] - max) / sum]));
  }

  /** The likeliest language after the start token, among `languages` or all it knows. */
  private likeliest(row: Float32Array, languages?: readonly string[], likely?: readonly string[]) {
    let best = 'en';
    let score = -Infinity;
    for (const [token, id] of Object.entries(this.config.lang_to_id)) {
      const code = token.slice(2, -2);
      if (languages && !languages.includes(code)) continue;
      // A word or two can sound like several languages: then it is one the person uses.
      const sure = row[id] + (likely?.includes(code) ? 2 : 0);
      if (sure > score) {
        best = code;
        score = sure;
      }
    }
    return best;
  }

  async release() {
    await Promise.allSettled([this.encoder.release(), this.decoder.release()]);
  }
}
