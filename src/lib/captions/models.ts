/**
 * The speech models live captions run on the device. nostr.buzz serves them under /models/, each at
 * the commit it was published as, and checks every file's SHA-256 before serving it (the server
 * fetches them as deploy/models/models.json lists; a change here goes there too).
 */

export interface SpeechModel {
  name: string;
  revision: string;
  encoder: string;
  decoder: string;
  /** Runs on the graphics chip (WebGPU with 16-bit floats); otherwise on the processor. */
  gpu: boolean;
  /** All its files together, in bytes, for the progress shown while they download. */
  bytes: number;
}

/** whisper-base on the graphics chip: fast, and good in many languages. */
export const GPU_MODEL: SpeechModel = {
  name: 'whisper-base',
  revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
  encoder: 'onnx/encoder_model_fp16.onnx',
  decoder: 'onnx/decoder_model_merged_fp16.onnx',
  gpu: true,
  bytes: 41_332_612 + 104_727_818 + 1_036_584 + 3_832,
};

/** whisper-tiny on the processor: smaller, slower and less exact, for devices without WebGPU. */
export const CPU_MODEL: SpeechModel = {
  name: 'whisper-tiny',
  revision: 'ff4177021cc41f7db950912b73ea4fdf7d01d8e7',
  encoder: 'onnx/encoder_model_quantized.onnx',
  decoder: 'onnx/decoder_model_merged_quantized.onnx',
  gpu: false,
  bytes: 10_124_990 + 30_719_241 + 1_036_584 + 3_772,
};

export function modelFiles(model: SpeechModel) {
  const root = `/models/${model.name}/${model.revision}/`;
  return {
    encoder: root + model.encoder,
    decoder: root + model.decoder,
    generation: `${root}generation_config.json`,
    vocab: `${root}vocab.json`,
  };
}
