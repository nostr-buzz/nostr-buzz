/** What this device can do in calls, checked without loading the call code. */

// iPhones and iPads clean the voice themselves, and stop audio processing whenever a call or Siri
// interrupts, which would leave the other side in silence.
const appleMobile = () => typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

/** Noise removal runs a small neural network in an audio worklet. */
export function supportsNoiseFilter() {
  return typeof AudioContext !== 'undefined' && typeof AudioWorkletNode !== 'undefined' && typeof WebAssembly !== 'undefined' && !appleMobile();
}

// A WebAssembly module that uses one SIMD instruction: the vision models are built for it.
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
let videoEffects: boolean | undefined;

/**
 * Live captions run a speech model in a worker and keep it in the browser's storage.
 * Not on iPhones and iPads: Safari there has too little memory for the model next to a call.
 */
export function supportsLiveCaptions() {
  return typeof Worker !== 'undefined' && typeof AudioWorkletNode !== 'undefined' && typeof caches !== 'undefined'
    && typeof WebAssembly !== 'undefined' && WebAssembly.validate(SIMD_PROBE) && !appleMobile();
}

/**
 * Camera effects draw every frame with WebGL2 and find the person and the face with WebAssembly models.
 * Not on iPhones and iPads for now: Safari there hands frames over rotated and runs out of memory sooner.
 */
export function supportsVideoEffects() {
  if (videoEffects !== undefined) return videoEffects;
  if (typeof window === 'undefined' || appleMobile() || typeof VideoFrame === 'undefined' || typeof OffscreenCanvas === 'undefined'
    || typeof WebAssembly === 'undefined' || !WebAssembly.validate(SIMD_PROBE)) return (videoEffects = false);
  if (typeof MediaStreamTrackProcessor === 'undefined' && !('captureStream' in HTMLCanvasElement.prototype)) return (videoEffects = false);
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
    videoEffects = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    videoEffects = false;
  }
  return videoEffects;
}
