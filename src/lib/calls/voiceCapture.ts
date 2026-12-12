/** Preferred voice-call settings. The browser can use the headset's native format. */
export const voiceCapture = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: { ideal: 1 },
  sampleRate: { ideal: 48_000 },
} satisfies MediaTrackConstraints;
