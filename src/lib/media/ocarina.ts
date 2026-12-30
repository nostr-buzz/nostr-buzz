import { useSyncExternalStore } from 'react';

import { PLAY_EVENT } from '@/lib/media/player';
import type { OcarinaSong } from '@/lib/social/ocarina';
import { getAudioContext } from '@/lib/sounds';

/** Plays ocarina songs from their notes. One at a time, and never over a song or a voice message. */
interface Playing { id?: string; /** Which note sounds now. */ note: number }
const SILENT: Playing = { note: -1 };
/** Tells the app's other players apart from this one. */
const SELF = {};
/** A breath between notes, so that the same note twice is heard twice. */
const BREATH = 0.03;

let state = SILENT;
let halt: (() => void) | undefined;
let listening = false;
const watchers = new Set<() => void>();
function set(next: Playing) {
  state = next;
  for (const tell of watchers) tell();
}
const watch = (tell: () => void) => { watchers.add(tell); return () => void watchers.delete(tell); };
/** The note a song is at, -1 while it is silent. */
export const useSongNote = (id: string): number => useSyncExternalStore(watch, () => state.id === id ? state.note : -1);

const pitch = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** The hollow voice of the clay: nearly one pure tone, a little shake, and air around it. */
function voice(audio: AudioContext) {
  const out = audio.createGain();
  out.gain.value = 0.32;
  out.connect(audio.destination);
  const wind = audio.createGain();
  wind.gain.value = 0;
  wind.connect(out);

  const tones = ([[1, 1], [2, 0.09], [3, 0.05]] as const).map(([times, loud]) => {
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    gain.gain.value = loud;
    tone.connect(gain).connect(wind);
    return { tone, times };
  });
  const shake = audio.createOscillator();
  const depth = audio.createGain();
  shake.frequency.value = 5.2;
  depth.gain.value = 9;
  shake.connect(depth);
  for (const { tone } of tones) depth.connect(tone.detune);

  const hiss = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
  const samples = hiss.getChannelData(0);
  for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
  const air = audio.createBufferSource();
  air.buffer = hiss;
  air.loop = true;
  const band = audio.createBiquadFilter();
  band.type = 'bandpass';
  band.Q.value = 6;
  const airGain = audio.createGain();
  airGain.gain.value = 0.12;
  air.connect(band).connect(airGain).connect(wind);

  const sources = [...tones.map(({ tone }) => tone), shake, air];
  return {
    blow(midi: number, at: number, length: number) {
      const hertz = pitch(midi);
      for (const { tone, times } of tones) tone.frequency.setValueAtTime(hertz * times, at);
      band.frequency.setValueAtTime(hertz, at);
      const end = at + Math.max(0.08, length - BREATH);
      wind.gain.setValueAtTime(0, at);
      wind.gain.linearRampToValueAtTime(1, at + 0.035);
      wind.gain.linearRampToValueAtTime(0.82, Math.max(at + 0.036, end - 0.05));
      wind.gain.linearRampToValueAtTime(0, end);
    },
    start(at: number, until: number, ended?: () => void) {
      for (const source of sources) { source.start(at); source.stop(until); }
      shake.onended = () => { out.disconnect(); ended?.(); };
    },
    silence() {
      const now = audio.currentTime;
      out.gain.setValueAtTime(out.gain.value, now);
      // Not cut at once: that clicks.
      out.gain.linearRampToValueAtTime(0, now + 0.04);
      for (const source of sources) source.stop(now + 0.05);
    },
  };
}

export function stopSong(): void {
  halt?.();
  halt = undefined;
  if (state !== SILENT) set(SILENT);
}

/** One note, as a key is pressed. */
export function playNote(midi: number, seconds = 0.35): void {
  const audio = getAudioContext();
  if (!audio) return;
  stopSong();
  void audio.resume().then(() => {
    const sound = voice(audio);
    const at = audio.currentTime + 0.01;
    sound.blow(midi, at, seconds);
    sound.start(at, at + seconds + 0.05);
  }, () => undefined);
}

export function playSong(id: string, { notes, bpm }: Pick<OcarinaSong, 'notes' | 'bpm'>): void {
  const audio = getAudioContext();
  if (!audio || !notes.length) return;
  stopSong();
  if (!listening) {
    listening = true;
    window.addEventListener(PLAY_EVENT, (event) => { if ((event as CustomEvent<unknown>).detail !== SELF) stopSong(); });
  }
  window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: SELF }));
  set({ id, note: 0 });
  let stopped = false;
  let frame = 0;
  halt = () => { stopped = true; };
  void audio.resume().then(() => {
    if (stopped) return;
    const sound = voice(audio);
    const start = audio.currentTime + 0.05;
    const starts: number[] = [];
    let at = start;
    for (const note of notes) {
      const length = note.beats * 60 / bpm;
      starts.push(at);
      sound.blow(note.midi, at, length);
      at += length;
    }
    halt = () => { stopped = true; cancelAnimationFrame(frame); sound.silence(); };
    sound.start(start, at + 0.05, () => { if (!stopped) stopSong(); });
    const follow = () => {
      const now = audio.currentTime;
      const note = Math.max(0, starts.findLastIndex((time) => time <= now));
      if (note !== state.note) set({ id, note });
      frame = requestAnimationFrame(follow);
    };
    follow();
  }, () => { if (!stopped) stopSong(); });
}
