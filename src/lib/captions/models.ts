/**
 * The speech models that run on the device, for live captions, voice messages and dictation. nostr.buzz serves them under /models/, each at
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

/**
 * whisper-large-v3-turbo on the graphics chip of a computer, for dictation: a big download, and exact in
 * many languages. On spoken Persian it gets one word in five wrong, where whisper-base gets four.
 */
export const BEST_MODEL: SpeechModel = {
  name: 'whisper-large-v3-turbo',
  revision: '20ccdf3fb3c2a33b7f66a4da0ce50b4b1c2db0c0',
  encoder: 'onnx/encoder_model_q4f16.onnx',
  decoder: 'onnx/decoder_model_merged_q4f16.onnx',
  gpu: true,
  bytes: 369_974_078 + 193_505_017 + 1_036_558 + 3_897,
};

/** Silero VAD, which tells a voice from birds, wind and other sounds while someone dictates. */
export const VOICE_MODEL = {
  url: '/models/silero-vad/e71cae966052b992a7eca6b17738916ce0eca4ec/onnx/model.onnx',
  bytes: 2_243_022,
};

/** Where the models are kept on the device. */
export const MODEL_CACHE = 'speech-models';

/** A page in place of a file: what some servers answer for an address they don't know, as if all were well. */
export const isPage = (response: Response) => !!response.headers.get('Content-Type')?.includes('text/html');

/** Whether all of a model is on this device already. */
export async function hasModel(model: SpeechModel): Promise<boolean> {
  try {
    if (!await caches.has(MODEL_CACHE)) return false;
    const cache = await caches.open(MODEL_CACHE);
    return (await Promise.all(Object.values(modelFiles(model)).map(url => cache.match(url)))).every(file => file && !isPage(file));
  } catch {
    return false;
  }
}

export function modelFiles(model: SpeechModel) {
  const root = `/models/${model.name}/${model.revision}/`;
  return {
    encoder: root + model.encoder,
    decoder: root + model.decoder,
    generation: `${root}generation_config.json`,
    vocab: `${root}vocab.json`,
  };
}
