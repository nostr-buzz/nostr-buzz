/**
 * Sound + haptics for nostr.buzz.
 *
 * Browsers only allow audio after a user gesture, so `primeAudio()` is called on
 * the first pointer/key interaction to unlock both the <audio> element and the
 * WebAudio context. Every call here fails silently: sound is never critical.
 */

import type { MessageTone } from '@/contexts/AppContext';

const BUZZ_SOUND_URL = '/sounds/buzz.mp3';

let buzzAudio: HTMLAudioElement | undefined;
let audioContext: AudioContext | undefined;

function getBuzzAudio(): HTMLAudioElement | undefined {
  if (typeof Audio === 'undefined') return undefined;
  if (!buzzAudio) {
    buzzAudio = new Audio(BUZZ_SOUND_URL);
    buzzAudio.preload = 'auto';
  }
  return buzzAudio;
}

function getAudioContext(): AudioContext | undefined {
  if (typeof window === 'undefined' || typeof window.AudioContext === 'undefined') return undefined;
  audioContext ??= new window.AudioContext();
  return audioContext;
}

/** Unlock audio playback. Safe to call many times. */
export function primeAudio(): void {
  try {
    getBuzzAudio()?.load();
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  } catch {
    // Audio is optional.
  }
}

export function playBuzzSound(): void {
  const audio = getBuzzAudio();
  if (!audio) return;
  try {
    audio.currentTime = 0;
    void audio.play().catch(() => undefined);
  } catch {
    // Autoplay blocked or unsupported.
  }
}

/** Each tone is a few notes: [frequency in Hz, start offset in s, length in s]. */
const MESSAGE_TONES: Record<MessageTone, { wave: OscillatorType; notes: [number, number, number][] }> = {
  pop: { wave: 'sine', notes: [[880, 0, 0.22], [1318.5, 0.09, 0.22]] },
  chime: { wave: 'sine', notes: [[659.3, 0, 0.3], [880, 0.12, 0.3], [1174.7, 0.24, 0.45]] },
  ding: { wave: 'triangle', notes: [[1568, 0, 0.7]] },
  drop: { wave: 'sine', notes: [[783.99, 0, 0.18], [523.25, 0.1, 0.3]] },
};

export const MESSAGE_TONE_NAMES = Object.keys(MESSAGE_TONES) as MessageTone[];

/** A soft sound for incoming messages, synthesized so no extra asset is needed. */
export function playMessageSound(tone: MessageTone = 'pop'): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') void ctx.resume();
    const start = ctx.currentTime;
    const { wave, notes } = MESSAGE_TONES[tone] ?? MESSAGE_TONES.pop;
    for (const [frequency, offset, length] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.18, start + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + length);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start + offset);
      osc.stop(start + offset + length + 0.03);
    }
  } catch {
    // Audio is optional.
  }
}

/**
 * Ring until the returned function is called: a two-tone ringtone (with vibration) for an
 * incoming call, a quiet ringback tone for an outgoing one.
 */
export function startRinging(direction: 'incoming' | 'outgoing'): () => void {
  const ctx = getAudioContext();
  const incoming = direction === 'incoming';
  const oscillators = new Set<OscillatorNode>();
  const ring = () => {
    if (incoming) vibrate([400, 200, 400]);
    if (!ctx) return;
    try {
      if (ctx.state !== 'running') {
        void ctx.resume().catch(() => undefined);
        return;
      }
      const start = ctx.currentTime;
      const notes: [number, number, number][] = incoming
        ? [[880, 0, 0.35], [1108.7, 0.4, 0.35], [880, 0.8, 0.35], [1108.7, 1.2, 0.45]]
        : [[440, 0, 1]];
      for (const [frequency, offset, length] of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = frequency;
        oscillators.add(osc);
        osc.onended = () => {
          oscillators.delete(osc);
          osc.disconnect();
          gain.disconnect();
        };
        gain.gain.setValueAtTime(0.0001, start + offset);
        gain.gain.exponentialRampToValueAtTime(incoming ? 0.22 : 0.06, start + offset + 0.03);
        gain.gain.setValueAtTime(incoming ? 0.22 : 0.06, start + offset + length - 0.06);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + length);
        osc.connect(gain).connect(ctx.destination);
        osc.start(start + offset);
        osc.stop(start + offset + length + 0.03);
      }
    } catch {
      // Audio is optional.
    }
  };
  ring();
  const timer = setInterval(ring, 3000);
  return () => {
    clearInterval(timer);
    for (const osc of oscillators) osc.stop();
    if (incoming) vibrate(0);
  };
}

export function vibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(pattern);
  } catch {
    // Unsupported (e.g. iOS Safari).
  }
}

export const BUZZ_VIBRATION = [120, 60, 120, 60, 120, 60, 300];

/** Time from a bomb landing to its explosion. The sound, shaking and animation all share it. */
export const BOMB_FUSE_MS = 1100;

/** Fuse ticks, then one long rumble with two aftershocks. */
export const BOMB_VIBRATION = [25, 175, 25, 175, 25, 175, 25, 175, 25, 275, 700, 90, 220, 70, 120];
export const BOMB_SENT_VIBRATION = [25, 175, 25, 175, 25, 175, 25, 175, 25, 275, 280, 60, 110];

let noiseBuffer: AudioBuffer | undefined;

/** Three seconds of white noise, made once: every hiss, crack and rumble is filtered from it. */
function getNoise(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer?.sampleRate === ctx.sampleRate) return noiseBuffer;
  const length = ctx.sampleRate * 3;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffer = buffer;
  return buffer;
}

/**
 * A cartoon bomb, synthesized: a crackling fuse, then a deep boom with grit, falling debris
 * and a rumbling tail. `volume` is lower for the sender.
 */
export function playBombSound(volume = 1): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime + 0.02;
    const fuse = BOMB_FUSE_MS / 1000;
    const boom = now + fuse;
    const noise = getNoise(ctx);

    const master = ctx.createGain();
    master.gain.value = volume;
    // A limiter keeps the boom loud without clipping on phone speakers.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 8;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.3;
    master.connect(limiter).connect(ctx.destination);

    const noiseSource = () => {
      const source = ctx.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      return source;
    };
    const burst = (at: number, length: number, level: number, type: BiquadFilterType, frequency: number) => {
      const source = noiseSource();
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(level, at);
      amp.gain.exponentialRampToValueAtTime(0.0001, at + length);
      source.connect(filter).connect(amp).connect(master);
      source.start(at, Math.random() * 2.5);
      source.stop(at + length + 0.02);
    };

    // The fuse: a fluttering hiss with sparks popping off it.
    const hiss = noiseSource();
    const hissBand = ctx.createBiquadFilter();
    hissBand.type = 'bandpass';
    hissBand.frequency.value = 5200;
    hissBand.Q.value = 0.9;
    const hissGain = ctx.createGain();
    hissGain.gain.setValueAtTime(0.0001, now);
    hissGain.gain.exponentialRampToValueAtTime(0.08, now + 0.08);
    for (let at = now + 0.12; at < boom - 0.06; at += 0.05) hissGain.gain.setValueAtTime(0.04 + Math.random() * 0.08, at);
    hissGain.gain.setValueAtTime(0.1, boom - 0.05);
    hissGain.gain.exponentialRampToValueAtTime(0.0001, boom);
    hiss.connect(hissBand).connect(hissGain).connect(master);
    hiss.start(now, Math.random() * 2);
    hiss.stop(boom + 0.02);
    for (let i = 0; i < 9; i++) {
      burst(now + 0.1 + Math.random() * (fuse - 0.2), 0.012 + Math.random() * 0.02, 0.1 + Math.random() * 0.12, 'highpass', 2800);
    }

    // The blast: a sharp crack, then a gritty roar that darkens as it fades.
    burst(boom, 0.09, 1, 'highpass', 900);
    const body = noiseSource();
    const grit = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / (curve.length - 1)) * 2 - 1) * 3);
    grit.curve = curve;
    grit.oversample = '2x';
    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'lowpass';
    bodyFilter.Q.value = 0.7;
    bodyFilter.frequency.setValueAtTime(6500, boom);
    bodyFilter.frequency.exponentialRampToValueAtTime(900, boom + 0.25);
    bodyFilter.frequency.exponentialRampToValueAtTime(150, boom + 1.8);
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, boom);
    bodyGain.gain.exponentialRampToValueAtTime(1.1, boom + 0.008);
    bodyGain.gain.exponentialRampToValueAtTime(0.35, boom + 0.35);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, boom + 2.6);
    body.connect(grit).connect(bodyFilter).connect(bodyGain).connect(master);
    body.start(boom, Math.random() * 2);
    body.stop(boom + 2.7);

    // A short slapback echo, as if off nearby walls.
    const echo = ctx.createDelay(1);
    echo.delayTime.value = 0.12;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.28;
    const echoTone = ctx.createBiquadFilter();
    echoTone.type = 'lowpass';
    echoTone.frequency.value = 1100;
    bodyGain.connect(echo).connect(echoTone).connect(feedback).connect(echo);
    echoTone.connect(master);

    // The thump you feel: a sine that drops from a kick to a sub bass.
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(140, boom);
    thump.frequency.exponentialRampToValueAtTime(36, boom + 0.6);
    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(0.0001, boom);
    thumpGain.gain.exponentialRampToValueAtTime(0.95, boom + 0.006);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, boom + 1.3);
    thump.connect(thumpGain).connect(master);
    thump.start(boom);
    thump.stop(boom + 1.35);

    // A low rumble that rolls on after the blast.
    const rumble = noiseSource();
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 130;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.setValueAtTime(0.0001, boom);
    rumbleGain.gain.exponentialRampToValueAtTime(0.9, boom + 0.12);
    rumbleGain.gain.exponentialRampToValueAtTime(0.0001, boom + 3);
    rumble.connect(rumbleFilter).connect(rumbleGain).connect(master);
    rumble.start(boom, Math.random() * 2);
    rumble.stop(boom + 3.05);

    // Debris landing.
    for (let i = 0; i < 12; i++) {
      const at = boom + 0.15 + Math.random() * 1.3;
      burst(at, 0.015 + Math.random() * 0.03, (0.35 - (at - boom) * 0.18) * (0.5 + Math.random() * 0.5), 'highpass', 1800 + Math.random() * 2400);
    }

    // The echo loop keeps itself alive: take the graph apart once everything is quiet.
    window.setTimeout(() => {
      for (const node of [echo, feedback, echoTone, master, limiter]) node.disconnect();
    }, (fuse + 3.6) * 1000);
  } catch {
    // Audio is optional.
  }
}
