/**
 * One player for songs and podcast episodes: it plays on while the person goes elsewhere in the
 * app, and the phone's lock screen and headphone buttons control it.
 */
import { useSyncExternalStore } from 'react';

/** Players announce when they start (the detail is their media element), so only one plays at a time. */
export const PLAY_EVENT = 'nostr-buzz:audio-play';

export interface Track {
  key: string;
  src: string;
  title: string;
  /** As the event says it; without one, its author's name stands there. */
  artist?: string;
  pubkey: string;
  image?: string;
  /** Its page in this app. */
  to: string;
  /** Seconds, when the event says so. */
  duration?: number;
  /** Speech: skips by seconds and other speeds make sense. */
  talk?: boolean;
}

export interface PlayerState {
  queue: readonly Track[];
  index: number;
  playing: boolean;
  /** Asked to play, and the sound isn't here yet. */
  waiting: boolean;
  failed: boolean;
  rate: number;
}
export interface PlayerTime { time: number; duration: number }

export const RATES = [1, 1.25, 1.5, 2, 0.75];
const IDLE: PlayerState = { queue: [], index: 0, playing: false, waiting: false, failed: false, rate: 1 };
const START: PlayerTime = { time: 0, duration: 0 };

let state = IDLE;
let clock = START;
const watchers = new Set<() => void>();
const clockWatchers = new Set<() => void>();
const set = (part: Partial<PlayerState>) => {
  state = { ...state, ...part };
  watchers.forEach((notify) => notify());
};
const setClock = (next: PlayerTime) => {
  clock = next;
  clockWatchers.forEach((notify) => notify());
};
const watch = (list: Set<() => void>) => (notify: () => void) => {
  list.add(notify);
  return () => void list.delete(notify);
};
const watchState = watch(watchers);
const watchClock = watch(clockWatchers);

export const usePlayer = (): PlayerState => useSyncExternalStore(watchState, () => state);
/** Apart from the rest: it changes a few times a second. */
export const usePlayerTime = (): PlayerTime => useSyncExternalStore(watchClock, () => clock);

/** Where long recordings were left, for as long as the app is open. */
const places = new Map<string, number>();
const current = (): Track | undefined => state.queue[state.index];

let audio: HTMLAudioElement | undefined;

/** Anything else on the page that makes sound: a video, a voice message, a call. */
const isLoud = (target: EventTarget | null): target is HTMLMediaElement => target instanceof HTMLMediaElement && !target.muted && target.volume > 0 && !target.paused;

function element(): HTMLAudioElement {
  if (audio) return audio;
  const player = audio = new Audio();
  player.preload = 'auto';
  const tick = () => {
    const track = current();
    if (!track) return;
    setClock({ time: player.currentTime, duration: Number.isFinite(player.duration) && player.duration > 0 ? player.duration : track.duration ?? 0 });
    if (track.talk) places.set(track.key, player.currentTime);
  };
  player.addEventListener('timeupdate', tick);
  player.addEventListener('seeked', tick);
  player.addEventListener('durationchange', tick);
  player.addEventListener('playing', () => set({ playing: true, waiting: false, failed: false }));
  player.addEventListener('waiting', () => set({ waiting: true }));
  player.addEventListener('pause', () => set({ playing: false, waiting: false }));
  player.addEventListener('ended', () => {
    const track = current();
    if (track) places.delete(track.key);
    if (state.index < state.queue.length - 1) go(state.index + 1);
    else {
      player.currentTime = 0;
      set({ playing: false, waiting: false });
    }
  });
  player.addEventListener('error', () => {
    if (!current() || !player.getAttribute('src')) return;
    // A song that is gone doesn't end the album.
    if (state.index < state.queue.length - 1) go(state.index + 1);
    else set({ playing: false, waiting: false, failed: true });
  });
  window.addEventListener(PLAY_EVENT, (event) => {
    if ((event as CustomEvent<HTMLMediaElement>).detail !== player) player.pause();
  });
  for (const name of ['playing', 'volumechange']) document.addEventListener(name, ({ target }) => { if (isLoud(target)) player.pause(); }, true);
  return player;
}

function hold(track: Track) {
  if (!('mediaSession' in navigator)) return;
  const session = navigator.mediaSession;
  session.metadata = new MediaMetadata({ title: track.title, artist: track.artist ?? '', artwork: track.image ? [{ src: track.image }] : [] });
  const on = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try {
      session.setActionHandler(action, handler);
    } catch {
      // This browser doesn't know the button.
    }
  };
  on('play', play);
  on('pause', pause);
  on('stop', closePlayer);
  on('previoustrack', track.talk ? null : previous);
  on('nexttrack', state.index < state.queue.length - 1 ? next : null);
  on('seekbackward', track.talk ? () => skip(-15) : null);
  on('seekforward', track.talk ? () => skip(30) : null);
  on('seekto', ({ seekTime }) => { if (seekTime !== undefined) seek(seekTime); });
}

function play() {
  const player = element();
  const track = current();
  if (!track) return;
  if (state.failed) player.load();
  set({ waiting: true, failed: false });
  window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: player }));
  for (const other of document.querySelectorAll('video, audio')) if (isLoud(other) && !other.srcObject) other.pause();
  player.playbackRate = state.rate;
  void player.play().catch((error: unknown) => {
    // Replaced by another song meanwhile: that one speaks for itself.
    if (error instanceof DOMException && error.name === 'AbortError') return;
    set({ playing: false, waiting: false });
  });
}

function go(index: number) {
  const track = state.queue[index];
  if (!track) return;
  const player = element();
  set({ index, failed: false });
  if (!track.talk && state.rate !== 1) set({ rate: 1 });
  player.src = track.src;
  player.defaultPlaybackRate = state.rate;
  const place = places.get(track.key) ?? 0;
  if (place > 5) player.currentTime = place;
  setClock({ time: place > 5 ? place : 0, duration: track.duration ?? 0 });
  hold(track);
  play();
}

export function playTrack(track: Track, queue: readonly Track[] = [track]): void {
  const index = queue.findIndex(({ key }) => key === track.key);
  set({ queue: index < 0 ? [track] : queue });
  go(Math.max(0, index));
}
export const playAt = (index: number): void => go(index);
export const pause = (): void => audio?.pause();
export const togglePlay = (): void => state.playing || state.waiting ? pause() : play();
export const next = (): void => go(state.index + 1);
/** Back to the start first, as every player does. */
export function previous(): void {
  if (clock.time > 3 || state.index === 0) seek(0);
  else go(state.index - 1);
}
export function seek(time: number): void {
  const player = element();
  player.currentTime = Math.max(0, clock.duration ? Math.min(time, clock.duration) : time);
  setClock({ ...clock, time: player.currentTime });
}
export const skip = (by: number): void => seek(clock.time + by);
export function changeRate(): void {
  const rate = RATES[(RATES.indexOf(state.rate) + 1) % RATES.length];
  set({ rate });
  if (audio) audio.playbackRate = rate;
}
export function closePlayer(): void {
  set({ ...IDLE, rate: state.rate });
  setClock(START);
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
}
