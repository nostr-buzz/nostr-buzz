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

export function getAudioContext(): AudioContext | undefined {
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

/** Their names, for `t`. */
export const TONE_LABELS: Record<MessageTone, string> = { pop: 'Pop', chime: 'Chime', ding: 'Ding', drop: 'Drop' };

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
export function startRinging(direction: 'incoming' | 'outgoing' | 'waiting', until = Infinity): () => void {
  const ctx = getAudioContext();
  const incoming = direction === 'incoming';
  const oscillators = new Set<OscillatorNode>();
  const ring = () => {
    // A mobile browser may run this interval before the timeout handler when resuming.
    if (Date.now() >= until) return;
    if (incoming) vibrate([400, 200, 400]);
    else if (direction === 'waiting') vibrate([120, 120, 120]);
    if (!ctx) return;
    try {
      if (ctx.state !== 'running') {
        void ctx.resume().catch(() => undefined);
        return;
      }
      const start = ctx.currentTime;
      const notes: [number, number, number][] = incoming
        ? [[880, 0, 0.35], [1108.7, 0.4, 0.35], [880, 0.8, 0.35], [1108.7, 1.2, 0.45]]
        // Short and soft, next to someone's voice.
        : direction === 'waiting' ? [[660, 0, 0.16], [660, 0.3, 0.16]]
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
    if (direction !== 'outgoing') vibrate(0);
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

/* ------------------------------------------------------------------ */
/*                     fireworks, hearts and rain                     */
/* ------------------------------------------------------------------ */

/** Seconds a rocket climbs before it bursts. */
export const FIREWORKS_RISE = 0.55;
/** When each rocket bursts, in seconds from the start. The sender sees the first three. */
export const FIREWORKS_BURSTS = [0.6, 0.95, 1.3, 1.65, 2.0, 2.45];
export const FIREWORKS_SENT_BURSTS = 3;
export const FIREWORKS_MS = 4300;
/** The big heart beats twice (lub-dub, lub-dub), then bursts into small hearts. */
export const HEART_BEATS = [0.42, 0.6, 1.0, 1.18];
export const HEARTS_BURST = 1.55;
export const HEARTS_MS = 4100;
export const RAIN_MS = 3700;
/** The sender's lighter versions: things fly up and away. */
export const SENT_EFFECT_MS = 2700;

/** Short buzzes at `times` (seconds), for vibration patterns that land on the picture's beats. */
function pulses(times: number[], length: number | number[]): number[] {
  const pattern: number[] = [0];
  let at = 0;
  times.forEach((time, i) => {
    const buzz = Array.isArray(length) ? length[i] : length;
    pattern.push(Math.max(0, Math.round(time * 1000 - at)), buzz);
    at = time * 1000 + buzz;
  });
  return pattern;
}

export const FIREWORKS_VIBRATION = pulses(FIREWORKS_BURSTS, [45, 45, 45, 50, 60, 90]);
export const HEARTS_VIBRATION = pulses([...HEART_BEATS, HEARTS_BURST], [70, 45, 70, 45, 140]);
export const RAIN_VIBRATION = [15, 90, 15, 130, 15, 110, 15, 160, 15];
export const SENT_EFFECT_VIBRATION = [20, 60, 30];

/** A master gain into a limiter, plus noise helpers, for one synthesized effect sound. */
function effectBus(ctx: AudioContext, volume: number, seconds: number) {
  const master = ctx.createGain();
  master.gain.value = volume;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -14;
  limiter.knee.value = 8;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  master.connect(limiter).connect(ctx.destination);
  const noise = getNoise(ctx);

  /** Panned a little left or right, so bursts seem to come from around the screen. */
  const out = (pan: number): AudioNode => {
    if (typeof ctx.createStereoPanner !== 'function' || pan === 0) return master;
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    panner.connect(master);
    return panner;
  };
  const hiss = (at: number, length: number, level: number, type: BiquadFilterType, frequency: number, to: AudioNode = master) => {
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(level, at + 0.004);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + length);
    source.connect(filter).connect(amp).connect(to);
    source.start(at, Math.random() * 2.5);
    source.stop(at + length + 0.02);
  };
  const tone = (at: number, from: number, to: number, length: number, level: number, wave: OscillatorType = 'sine', into: AudioNode = master) => {
    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(from, at);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, at + length);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(level, at + Math.min(0.012, length / 4));
    amp.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(amp).connect(into);
    osc.start(at);
    osc.stop(at + length + 0.02);
  };
  const done = () => window.setTimeout(() => {
    master.disconnect();
    limiter.disconnect();
  }, seconds * 1000);
  return { master, out, hiss, tone, done };
}

/** Rockets whistling up, bursting with a thump and a crack, some crackling as they fall. */
export function playFireworksSound(volume = 1, bursts = FIREWORKS_BURSTS.length): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime + 0.02;
    const { out, hiss, tone, done } = effectBus(ctx, volume, FIREWORKS_MS / 1000 + 0.5);
    FIREWORKS_BURSTS.slice(0, bursts).forEach((time, i) => {
      const at = now + time;
      const side = out((i % 2 ? 1 : -1) * (0.2 + Math.random() * 0.4));
      // The climb: a thin whistle that rises, over a soft hiss.
      tone(at - FIREWORKS_RISE, 700 + Math.random() * 200, 1700 + Math.random() * 500, FIREWORKS_RISE, 0.035, 'sine', side);
      hiss(at - FIREWORKS_RISE, FIREWORKS_RISE, 0.03, 'bandpass', 3200, side);
      // The burst: a deep thump, a crack and a dull boom that fades with distance.
      tone(at, 130, 42, 0.55, 0.55, 'sine', side);
      hiss(at, 0.07, 0.45, 'highpass', 1400, side);
      hiss(at, 0.9, 0.22, 'lowpass', 900, side);
      // Every other burst crackles as its sparks fall.
      if (i % 2 === 1 || i === bursts - 1) {
        for (let k = 0; k < 22; k++) {
          hiss(at + 0.25 + Math.random() * 0.9, 0.008 + Math.random() * 0.012, 0.04 + Math.random() * 0.1, 'highpass', 3500, side);
        }
      }
    });
    done();
  } catch {
    // Audio is optional.
  }
}

/** A heartbeat (lub-dub, twice) and a sparkling chime as the heart bursts. Sent: the chime alone. */
export function playHeartsSound(volume = 1, outgoing = false): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime + 0.02;
    const { master, hiss, tone, done } = effectBus(ctx, volume, HEARTS_MS / 1000 + 0.5);
    if (!outgoing) {
      HEART_BEATS.forEach((time, i) => {
        const strong = i % 2 === 0;
        tone(now + time, strong ? 78 : 70, 42, strong ? 0.22 : 0.18, strong ? 0.75 : 0.5);
        hiss(now + time, 0.05, strong ? 0.08 : 0.05, 'lowpass', 300);
      });
    }
    const chime = now + (outgoing ? 0.08 : HEARTS_BURST);
    // A bright major arpeggio with soft octaves, ringing like little bells.
    [1046.5, 1318.5, 1568, 2093, 2637].forEach((frequency, i) => {
      const at = chime + i * 0.055;
      tone(at, frequency, frequency, 1.3, 0.1, 'sine', master);
      tone(at, frequency / 2, frequency / 2, 0.9, 0.035, 'triangle', master);
    });
    hiss(chime, 0.8, 0.025, 'bandpass', 7500);
    done();
  } catch {
    // Audio is optional.
  }
}

/** Light plinks, like drops on glass. Sent: fewer, rising, with a whoosh up. */
export function playRainSound(volume = 1, outgoing = false): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime + 0.02;
    const { out, hiss, tone, done } = effectBus(ctx, volume, RAIN_MS / 1000 + 0.5);
    const notes = [1318.5, 1568, 1760, 2093, 2349, 2637];
    const count = outgoing ? 9 : 22;
    for (let i = 0; i < count; i++) {
      const at = now + (outgoing ? 0.05 + i * 0.07 : 0.2 + Math.random() * 2);
      const note = outgoing ? notes[Math.min(notes.length - 1, Math.floor((i / count) * notes.length))] : notes[Math.floor(Math.random() * notes.length)];
      tone(at, note, note * 0.98, 0.14, 0.05 + Math.random() * 0.06, 'sine', out(Math.random() * 1.2 - 0.6));
    }
    if (outgoing) hiss(now, 0.6, 0.06, 'bandpass', 1400);
    done();
  } catch {
    // Audio is optional.
  }
}
