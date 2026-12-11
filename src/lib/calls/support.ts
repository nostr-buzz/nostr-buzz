/** What this device can do in calls, checked without loading the call code. */

// iPhones and iPads clean the voice themselves, and stop audio processing whenever a call or Siri
// interrupts, which would leave the other side in silence.
const appleMobile = () => typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

/** Noise removal runs a small neural network in an audio worklet. */
export function supportsNoiseFilter() {
  return typeof AudioContext !== 'undefined' && typeof AudioWorkletNode !== 'undefined' && typeof WebAssembly !== 'undefined' && !appleMobile();
}
