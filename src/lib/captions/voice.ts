import type * as Ort from 'onnxruntime-web';

/**
 * Tells a human voice from every other sound, such as birds, wind or a keyboard, with Silero VAD (MIT):
 * a small network that runs on the processor, much faster than the sound comes in.
 */

/** Samples it listens to at a time: 32 ms of 16 kHz sound. */
export const VOICE_FRAME = 512;
/** It hears the end of the last piece again before each new one. */
const CONTEXT = 64;

export class VoiceDetector {
  private state: Ort.Tensor;
  private context = new Float32Array(CONTEXT);

  private constructor(private readonly ort: typeof Ort, private readonly session: Ort.InferenceSession) {
    this.state = this.fresh();
  }

  static async load(ort: typeof Ort, model: ArrayBuffer): Promise<VoiceDetector> {
    return new VoiceDetector(ort, await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] }));
  }

  private fresh() {
    return new this.ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
  }

  /** Forgets what it heard. */
  reset() {
    this.state = this.fresh();
    this.context = new Float32Array(CONTEXT);
  }

  /** How likely someone speaks in these VOICE_FRAME samples, 0 to 1. */
  async hear(samples: Float32Array): Promise<number> {
    const input = new Float32Array(CONTEXT + VOICE_FRAME);
    input.set(this.context);
    input.set(samples, CONTEXT);
    this.context = input.slice(-CONTEXT);
    const { Tensor } = this.ort;
    const result = await this.session.run({
      input: new Tensor('float32', input, [1, input.length]), state: this.state, sr: new Tensor('int64', BigInt64Array.from([16000n]), []),
    });
    this.state = result.stateN;
    return (result.output.data as Float32Array)[0];
  }
}
