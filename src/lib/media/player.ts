/**
 * One player for songs and podcast episodes: it plays on while the person goes elsewhere in the
 * app, and the phone's lock screen and headphone buttons control it.
 */
import { useSyncExternalStore } from 'react';

/** Players announce when they start (the detail is their media element), so only one plays at a time. */
export const PLAY_EVENT = 'nostr-buzz:audio-play';
const STORE = 'nostr-buzz:player';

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
  /** A song kept on this device: its id there. Its sound is found when it plays. */
  file?: string;
}

export type Repeat = 'off' | 'all' | 'one';

export interface PlayerState {
  queue: readonly Track[];
  index: number;
  playing: boolean;
  /** Asked to play, and the sound isn't here yet. */
  waiting: boolean;
  failed: boolean;
  rate: number;
  shuffle: boolean;
  repeat: Repeat;
  /** From 0 to 1. */
  volume: number;
  /** When the music stops by itself: a time (ms), or once this song ends. */
  sleep?: number | 'end';
  /** Brought back from the last visit, and not played since. */
  resting?: boolean;
}
export interface PlayerTime { time: number; duration: number }

export const RATES = [1, 1.25, 1.5, 2, 0.75];
export const MAX_QUEUE = 500;
const IDLE: PlayerState = { queue: [], index: 0, playing: false, waiting: false, failed: false, rate: 1, shuffle: false, repeat: 'off', volume: 1 };
const START: PlayerTime = { time: 0, duration: 0 };

const kept = restore();
let state = kept.state;
let clock = kept.clock;
/** The queue as it was before it was shuffled. */
let ordered: readonly Track[] | undefined = kept.ordered;
const watchers = new Set<() => void>();
const clockWatchers = new Set<() => void>();
const set = (part: Partial<PlayerState>) => {
  const before = state;
  state = { ...state, ...part };
  if (KEPT.some((name) => before[name] !== state[name])) remember();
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

/* ---------- what is kept for the next visit ---------- */

/** What changes the kept copy. Not a constant above: `restore` runs before it. */
const KEPT = ['queue', 'index', 'shuffle', 'repeat', 'volume'] as const;
let saving: ReturnType<typeof setTimeout> | undefined;

/** A picture made for this visit (blob:) means nothing in the next one. */
const plain = ({ image, ...track }: Track): Track => (image && !image.startsWith('blob:') ? { ...track, image } : track);

function save() {
  clearTimeout(saving);
  saving = undefined;
  try {
    const { queue, index, shuffle, repeat, volume } = state;
    localStorage.setItem(STORE, JSON.stringify({ queue: queue.map(plain), index, shuffle, repeat, volume, time: Math.floor(clock.time), ...(ordered && { ordered: ordered.map(({ key }) => key) }) }));
  } catch {
    // Not remembered.
  }
}
function remember() {
  saving ??= setTimeout(save, 400);
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { if (state.queue.length) save(); });

export function isTrack(value: unknown): value is Track {
  const track = value as Partial<Record<keyof Track, unknown>> | null;
  return !!track && typeof track === 'object' && ['key', 'src', 'title', 'pubkey', 'to'].every((name) => typeof track[name as keyof Track] === 'string')
    && (typeof track.file === 'string' || /^https:\/\//.test(track.src as string)) && (track.to === '' || /^\/(?!\/)/.test(track.to as string));
}

function restore(): { state: PlayerState; clock: PlayerTime; ordered?: readonly Track[] } {
  const none = { state: IDLE, clock: START };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Record<string, unknown> | null;
    if (!raw) return none;
    const queue = Array.isArray(raw.queue) ? raw.queue.filter(isTrack).slice(0, MAX_QUEUE) : [];
    const index = typeof raw.index === 'number' && queue[raw.index] ? raw.index : 0;
    const time = typeof raw.time === 'number' && raw.time > 0 ? raw.time : 0;
    const keys = Array.isArray(raw.ordered) ? raw.ordered : undefined;
    const byKey = new Map(queue.map((track) => [track.key, track]));
    return {
      state: {
        ...IDLE, queue, index, resting: queue.length > 0, shuffle: raw.shuffle === true,
        repeat: raw.repeat === 'all' || raw.repeat === 'one' ? raw.repeat : 'off',
        volume: typeof raw.volume === 'number' && raw.volume >= 0 && raw.volume <= 1 ? raw.volume : 1,
      },
      clock: { time, duration: queue[index]?.duration ?? 0 },
      ordered: keys?.flatMap((key) => byKey.get(key as string) ?? []),
    };
  } catch {
    return none;
  }
}

/* ---------- songs kept on this device ---------- */

/** Finds the sound of a song by its id on this device. Set by the module that keeps them. */
let findFile: (id: string) => Blob | Promise<Blob | undefined> | undefined = () => undefined;
export function setFileSource(find: typeof findFile): void {
  findFile = find;
}
/** Covers and names found again after a restart, and songs that are gone since. */
export function refreshTracks(change: (track: Track) => Track | undefined): void {
  const here = current()?.key;
  const queue = state.queue.flatMap((track) => change(track) ?? []);
  ordered = ordered?.flatMap((track) => change(track) ?? []);
  const index = queue.findIndex(({ key }) => key === here);
  if (!queue.length || (index < 0 && !state.playing)) {
    if (state.queue.length) closePlayer();
    return;
  }
  set({ queue, index: Math.max(0, index) });
}

/** The place right now, for what moves with every frame. */
export const placeNow = (): number => audio?.currentTime ?? 0;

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
    prepareNext(player);
    if (Math.abs(player.currentTime - keptTime) > 5) {
      keptTime = player.currentTime;
      remember();
    }
    showPlace();
  };
  player.addEventListener('timeupdate', tick);
  player.addEventListener('seeked', tick);
  player.addEventListener('durationchange', tick);
  player.volume = state.volume;
  player.addEventListener('playing', () => {
    failures = 0;
    set({ playing: true, waiting: false, failed: false, resting: false });
    const track = current();
    if (track && heard !== track) {
      heard = track;
      heardBy.forEach((tell) => tell(track));
    }
  });
  player.addEventListener('waiting', () => set({ waiting: true }));
  player.addEventListener('pause', () => {
    // The next song is on its way: the pause between two of them is not a stop.
    if (!player.ended && !loading) set({ playing: false, waiting: false });
  });
  player.addEventListener('ended', () => {
    const track = current();
    if (track) places.delete(track.key);
    if (state.sleep === 'end') {
      set({ sleep: undefined });
      rest(player);
    } else if (state.repeat === 'one') {
      player.currentTime = 0;
      play();
    } else {
      const following = nextIndex();
      if (following === undefined) rest(player);
      else go(following);
    }
  });
  player.addEventListener('error', () => {
    if (!current() || !player.getAttribute('src')) return;
    failures++;
    // A song that is gone doesn't end the album. When none of them plays, it stops.
    const following = failures < state.queue.length ? nextIndex() : undefined;
    if (following !== undefined && (state.playing || state.waiting)) go(following);
    else set({ playing: false, waiting: false, failed: true });
  });
  window.addEventListener(PLAY_EVENT, (event) => {
    if ((event as CustomEvent<HTMLMediaElement>).detail !== player) player.pause();
  });
  for (const name of ['playing', 'volumechange']) document.addEventListener(name, ({ target }) => { if (isLoud(target)) player.pause(); }, true);
  return player;
}

/** How many songs in a row did not play. */
let failures = 0;
let keptTime = 0;
let heard: Track | undefined;
const heardBy = new Set<(track: Track) => void>();
/** Tells when a song starts to sound. */
export function onHeard(tell: (track: Track) => void): () => void {
  heardBy.add(tell);
  return () => void heardBy.delete(tell);
}

/** What follows this song, or nothing when the queue ends with it. */
function nextIndex(): number | undefined {
  if (state.index < state.queue.length - 1) return state.index + 1;
  return state.repeat === 'all' && state.queue.length ? 0 : undefined;
}
export const hasNext = ({ queue, index, repeat }: PlayerState): boolean => index < queue.length - 1 || (repeat === 'all' && queue.length > 1);

function rest(player: HTMLAudioElement) {
  player.currentTime = 0;
  set({ playing: false, waiting: false });
}

/** The next song starts to download a little before it is needed, so it follows without a gap. */
let ahead: HTMLAudioElement | undefined;
function prepareNext(player: HTMLAudioElement) {
  if (!Number.isFinite(player.duration) || player.duration - player.currentTime > 25) return;
  const following = nextIndex();
  const track = following === undefined ? undefined : state.queue[following];
  if (!track || track.file || track.talk || ahead?.src === track.src || track.src === player.src) return;
  ahead = new Audio();
  ahead.preload = 'auto';
  ahead.src = track.src;
}

/** The place in the song, for the lock screen. */
function showPlace() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState || !clock.duration) return;
  try {
    navigator.mediaSession.setPositionState({ duration: clock.duration, position: Math.min(clock.time, clock.duration), playbackRate: state.rate });
  } catch {
    // Not a place this browser takes.
  }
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
  on('nexttrack', hasNext(state) ? next : null);
  on('seekbackward', track.talk ? () => skip(-15) : null);
  on('seekforward', track.talk ? () => skip(30) : null);
  on('seekto', ({ seekTime }) => { if (seekTime !== undefined) seek(seekTime); });
}

function play() {
  const player = element();
  const track = current();
  if (!track) return;
  // Brought back from the last visit: nothing was downloaded for it yet.
  if (!player.getAttribute('src')) {
    if (!loading) go(state.index, clock.time);
    return;
  }
  if (state.failed) player.load();
  set({ waiting: true, failed: false, resting: false });
  window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: player }));
  for (const other of document.querySelectorAll('video, audio')) if (isLoud(other) && !other.srcObject) other.pause();
  player.playbackRate = state.rate;
  void player.play().catch((error: unknown) => {
    // Replaced by another song meanwhile: that one speaks for itself.
    if (error instanceof DOMException && error.name === 'AbortError') return;
    set({ playing: false, waiting: false });
  });
}

/** The address made for a song on this device, let go when another starts. */
let made: string | undefined;
/** Which start a slow answer belongs to. */
let loading = 0;
let starts = 0;

function go(index: number, from?: number) {
  const track = state.queue[index];
  if (!track) return;
  const player = element();
  const start = ++starts;
  loading = 0;
  heard = undefined;
  set({ index, failed: false, resting: false });
  if (!track.talk && state.rate !== 1) set({ rate: 1 });
  const place = from ?? places.get(track.key) ?? 0;
  const begin = (src: string) => {
    if (made) URL.revokeObjectURL(made);
    made = track.file ? src : undefined;
    player.src = src;
    player.defaultPlaybackRate = state.rate;
    if (place > 5) player.currentTime = place;
    setClock({ time: place > 5 ? place : 0, duration: track.duration ?? 0 });
    keptTime = place;
    hold(track);
    play();
  };
  if (!track.file) return begin(track.src);
  const file = findFile(track.file);
  // At once when it is at hand: phones let sound start only right after a touch.
  if (file instanceof Blob) return begin(URL.createObjectURL(file));
  player.pause();
  player.removeAttribute('src');
  loading = start;
  set({ waiting: true });
  void Promise.resolve(file).catch(() => undefined).then((found) => {
    if (start !== starts) return;
    loading = 0;
    if (found) begin(URL.createObjectURL(found));
    else set({ playing: false, waiting: false, failed: true });
  });
}

function shuffled<T>(items: readonly T[]): T[] {
  const mixed = [...items];
  for (let at = mixed.length - 1; at > 0; at--) {
    const other = Math.floor(Math.random() * (at + 1));
    [mixed[at], mixed[other]] = [mixed[other], mixed[at]];
  }
  return mixed;
}

/** Plays a list from one of its songs. With shuffle on, the others follow in any order. */
export function playTrack(track: Track, queue: readonly Track[] = [track]): void {
  let list = queue.some(({ key }) => key === track.key) ? queue : [track];
  if (list.length > MAX_QUEUE) {
    const at = list.findIndex(({ key }) => key === track.key);
    const first = Math.min(at, list.length - MAX_QUEUE);
    list = list.slice(first, first + MAX_QUEUE);
  }
  failures = 0;
  if (state.shuffle && !track.talk) {
    ordered = list;
    list = [track, ...shuffled(list.filter(({ key }) => key !== track.key))];
  } else ordered = undefined;
  set({ queue: list });
  go(list.findIndex(({ key }) => key === track.key));
}
/** A list in any order, from any of its songs. */
export function playShuffled(queue: readonly Track[]): void {
  if (!queue.length) return;
  set({ shuffle: true });
  playTrack(queue[Math.floor(Math.random() * queue.length)], queue);
}
export const playAt = (index: number): void => go(index);
export const pause = (): void => {
  // Still looking for the file: it must not start after all.
  if (loading) {
    loading = 0;
    starts++;
    set({ waiting: false });
  }
  audio?.pause();
};
export const togglePlay = (): void => state.playing || state.waiting ? pause() : play();
export function next(): void {
  const following = nextIndex();
  if (following !== undefined) go(following);
}

export function toggleShuffle(): void {
  const here = current();
  if (!state.shuffle) {
    ordered = state.queue;
    set({ shuffle: true, ...(here && { queue: [here, ...shuffled(state.queue.filter((track) => track !== here))], index: 0 }) });
  } else {
    const queue = ordered ?? state.queue;
    ordered = undefined;
    set({ shuffle: false, queue, index: Math.max(0, queue.findIndex(({ key }) => key === here?.key)) });
  }
  if (here) hold(here);
}
export function changeRepeat(): void {
  const order: Repeat[] = ['off', 'all', 'one'];
  set({ repeat: order[(order.indexOf(state.repeat) + 1) % order.length] });
  const here = current();
  if (here) hold(here);
}
export function setVolume(volume: number): void {
  const value = Math.min(1, Math.max(0, volume));
  set({ volume: value });
  if (audio) audio.volume = value;
}

/** Puts songs in the queue: right after this one, or at its end. With nothing on, they start. */
export function enqueue(tracks: readonly Track[], where: 'next' | 'end'): void {
  const here = current();
  if (!here) {
    if (tracks.length) playTrack(tracks[0], tracks);
    return;
  }
  const added = [...new Map(tracks.map((track) => [track.key, track])).values()].filter(({ key }) => key !== here.key);
  const keys = new Set(added.map(({ key }) => key));
  const put = (list: readonly Track[]) => {
    const others = list.filter(({ key }) => !keys.has(key));
    const at = where === 'next' ? others.findIndex(({ key }) => key === here.key) + 1 : others.length;
    return [...others.slice(0, at), ...added, ...others.slice(at)].slice(0, MAX_QUEUE);
  };
  if (ordered) ordered = put(ordered);
  const queue = put(state.queue);
  set({ queue, index: queue.findIndex(({ key }) => key === here.key) });
  hold(here);
}
export function removeAt(index: number): void {
  const gone = state.queue[index];
  if (!gone || index === state.index) return;
  ordered = ordered?.filter(({ key }) => key !== gone.key);
  set({ queue: state.queue.filter((_, at) => at !== index), index: index < state.index ? state.index - 1 : state.index });
}
export function moveTo(from: number, to: number): void {
  const here = current();
  if (!here || !state.queue[from] || !state.queue[to] || from === to) return;
  const queue = [...state.queue];
  queue.splice(to, 0, ...queue.splice(from, 1));
  set({ queue, index: queue.indexOf(here) });
}

let bedtime: ReturnType<typeof setTimeout> | undefined;
/** Stops the music after some minutes, once this song ends, or not at all. */
export function setSleep(after: number | 'end' | undefined): void {
  clearTimeout(bedtime);
  if (typeof after !== 'number') return set({ sleep: after });
  set({ sleep: Date.now() + after * 60_000 });
  bedtime = setTimeout(fadeOut, after * 60_000);
}
/** The last seconds grow quiet instead of stopping short. */
function fadeOut() {
  const player = element();
  let steps = 20;
  const timer = setInterval(() => {
    steps--;
    player.volume = state.volume * Math.max(0, steps / 20);
    if (steps > 0 && !player.paused) return;
    clearInterval(timer);
    pause();
    player.volume = state.volume;
    set({ sleep: undefined });
  }, 200);
}

/** Back to the start first, as every player does. */
export function previous(): void {
  if (clock.time > 3 || state.index === 0) seek(0);
  else go(state.index - 1);
}
export function seek(time: number): void {
  const player = element();
  // Nothing is loaded yet: the place is kept for when it plays.
  if (!player.getAttribute('src')) {
    setClock({ ...clock, time: Math.max(0, clock.duration ? Math.min(time, clock.duration) : time) });
    return;
  }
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
  const { rate, shuffle, repeat, volume } = state;
  clearTimeout(bedtime);
  starts++;
  loading = 0;
  ordered = undefined;
  heard = undefined;
  set({ ...IDLE, rate, shuffle, repeat, volume, sleep: undefined, resting: false });
  setClock(START);
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  if (made) URL.revokeObjectURL(made);
  made = undefined;
  ahead = undefined;
  save();
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
}
