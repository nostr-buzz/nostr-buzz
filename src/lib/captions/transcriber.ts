import type { CaptionsEvent, CaptionsRequest } from './captions.worker';
import { SAMPLE_RATE } from './features';
import { BEST_MODEL, hasModel } from './models';

/**
 * Recordings such as voice messages, written down on this device by the same speech model as live
 * captions. One worker serves them in turn and lets the model go a minute after the last one.
 */

interface Waiting {
  resolve: (result: { text: string; language: string }) => void;
  reject: (error: Error) => void;
  progress?: (share: number) => void;
}

let worker: Worker | undefined;
/** The big model of dictation writes these down too, once it is on the device. */
let best = false;
let idle: ReturnType<typeof setTimeout> | undefined;
let next = 0;
const waiting = new Map<number, Waiting>();

function close() {
  worker?.terminate();
  worker = undefined;
  for (const job of waiting.values()) job.reject(new Error('Stopped'));
  waiting.clear();
}

function open() {
  if (worker) return worker;
  worker = new Worker(new URL('./captions.worker.ts', import.meta.url), { type: 'module', name: 'transcriber' });
  worker.onmessage = ({ data }: MessageEvent<CaptionsEvent>) => {
    if (data.type === 'progress') {
      for (const job of waiting.values()) job.progress?.(data.total ? data.loaded / data.total : 0);
    } else if (data.type === 'file') {
      const job = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.text === null) job?.reject(new Error('Could not transcribe'));
      else job?.resolve({ text: data.text, language: data.language });
      if (!waiting.size) idle = setTimeout(close, 60_000);
    }
  };
  worker.onerror = () => close();
  return worker;
}

/** Any audio the browser can play, as 16 kHz mono. */
export async function decodeSpeech(blob: Blob): Promise<Float32Array> {
  const decoded = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(await blob.arrayBuffer());
  if (decoded.numberOfChannels === 1) return decoded.getChannelData(0);
  const mono = new Float32Array(decoded.length);
  for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
    const samples = decoded.getChannelData(channel);
    for (let i = 0; i < mono.length; i++) mono[i] += samples[i] / decoded.numberOfChannels;
  }
  return mono;
}

/**
 * The words in `audio` (16 kHz mono). `language`: a code, or 'auto' to find out. `progress` hears how
 * much of the model has arrived, the first time it is needed.
 */
export async function transcribe(audio: Float32Array, { language, gpu, progress }: {
  language: string;
  gpu: boolean;
  progress?: (share: number) => void;
}): Promise<{ text: string; language: string }> {
  clearTimeout(idle);
  if (!worker) best = gpu && await hasModel(BEST_MODEL);
  const id = ++next;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject, progress });
    const request: CaptionsRequest = { type: 'file', id, audio, language, gpu, best };
    open().postMessage(request, [audio.buffer]);
  });
}
