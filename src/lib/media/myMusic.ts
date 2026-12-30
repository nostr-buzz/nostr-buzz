/**
 * Someone's own music on this device: songs from their files, liked songs, their playlists and
 * what they heard last. Each account on the device has its own. Files and what was heard never
 * leave it; likes and playlists go to the person's other devices, encrypted (see musicSync.ts).
 */
import { useEffect, useSyncExternalStore } from 'react';

import { t } from '@/lib/i18n';
import { BEFORE, type Ledger, type LedgerEntry, listsOf, MAX_LIST, mergeEntries, type MyPlaylist, recordLists } from '@/lib/media/musicLedger';
import { onHeard, refreshTracks, setFileSource, type Track } from '@/lib/media/player';
import { readSong, type SongTags } from '@/lib/media/songTags';

export interface DeviceSong extends SongTags {
  id: string;
  owner: string;
  /** Milliseconds, when it was added. */
  added: number;
  file: Blob;
  /** The file's name and size, so the same one isn't added twice. */
  name: string;
}
export type { MyPlaylist };
interface Shelf {
  owner: string;
  liked: Track[];
  playlists: MyPlaylist[];
  recent: Track[];
  /** When each like and playlist last changed, for the other devices. */
  ledger?: Ledger;
}
export interface MyMusic extends Omit<Shelf, 'owner' | 'ledger'> {
  ready: boolean;
  failed: boolean;
  /** The songs from files, newest first. */
  songs: Track[];
}

export const MAX_SONG_BYTES = 200 * 1024 * 1024;
const MAX_RECENT = 30;
/** Whose music it is before anyone logs in. */
const NOBODY = 'nobody';

const EMPTY: MyMusic = { ready: false, failed: false, songs: [], liked: [], playlists: [], recent: [] };
let state = EMPTY;
let owner: string | undefined;
let ledger: Ledger = new Map();
const files = new Map<string, DeviceSong>();
const covers = new Map<string, string>();
const watchers = new Set<() => void>();
function set(part: Partial<MyMusic>) {
  state = { ...state, ...part };
  watchers.forEach((notify) => notify());
}

/* ---------- storage ---------- */

let database: Promise<IDBDatabase> | undefined;
function open(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('nostr-buzz-music', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('songs', { keyPath: 'id' }).createIndex('owner', 'owner');
      request.result.createObjectStore('shelves', { keyPath: 'owner' });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = undefined; };
      db.onclose = () => { database = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => { database = undefined; throw error; });
  return database;
}
const answer = <T,>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function write(store: 'songs' | 'shelves', change: (store: IDBObjectStore) => void): Promise<void> {
  const tx = (await open()).transaction(store, 'readwrite');
  change(tx.objectStore(store));
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error(t('Could not save')));
  });
}

/* ---------- songs as things to play ---------- */

function coverOf(song: DeviceSong): string | undefined {
  if (!song.cover) return undefined;
  const known = covers.get(song.id);
  if (known) return known;
  const made = URL.createObjectURL(song.cover);
  covers.set(song.id, made);
  return made;
}
const keyOf = (id: string) => `file:${id}`;
const trackOfFile = (song: DeviceSong): Track => ({
  key: keyOf(song.id), file: song.id, src: '', to: '', title: song.title, artist: song.artist ?? t('Unknown artist'),
  pubkey: song.owner === NOBODY ? '' : song.owner, image: coverOf(song), duration: song.duration,
});
/** As it is written down: pictures made for this visit are found again in the next. */
const written = ({ image, ...track }: Track): Track => (image && !image.startsWith('blob:') ? { ...track, image } : track);

/** The newest name and cover of a song from a file; nothing when it is gone. */
const current = (track: Track): Track | undefined => {
  if (!track.file) return track;
  const song = files.get(track.file);
  return song && trackOfFile(song);
};
const alive = (tracks: readonly Track[]) => tracks.flatMap((track) => current(track) ?? []);

const songList = () => [...files.values()].filter((song) => song.owner === owner).sort((a, b) => b.added - a.added).map(trackOfFile);

setFileSource((id) => files.get(id)?.file ?? open()
  .then((db) => answer<DeviceSong | undefined>(db.transaction('songs').objectStore('songs').get(id)))
  .then((song) => song?.file));

/* ---------- opening ---------- */

let opening: Promise<void> | undefined;
async function load(who: string) {
  const db = await open();
  const tx = db.transaction(['songs', 'shelves']);
  const [songs, shelf] = await Promise.all([
    answer<DeviceSong[]>(tx.objectStore('songs').index('owner').getAll(who)),
    answer<Shelf | undefined>(tx.objectStore('shelves').get(who)),
  ]);
  if (owner !== who) return;
  for (const song of songs) files.set(song.id, song);
  set({
    ready: true, failed: false, songs: songList(), liked: alive(shelf?.liked ?? []), recent: alive(shelf?.recent ?? []),
    playlists: (shelf?.playlists ?? []).map((list) => ({ ...list, tracks: alive(list.tracks) })),
  });
  // Lists from before there was a ledger count as old: what other devices say goes first.
  ledger = shelf?.ledger ?? recordLists(new Map(), writtenLists(), BEFORE);
  refreshTracks(current);
}

/** Opens one account's music. Another account's covers and lists leave the memory. */
export function openMyMusic(pubkey: string | undefined): Promise<void> {
  const who = pubkey ?? NOBODY;
  if (owner === who && opening) return opening;
  owner = who;
  files.clear();
  for (const cover of covers.values()) URL.revokeObjectURL(cover);
  covers.clear();
  ledger = new Map();
  set(EMPTY);
  return opening = load(who).catch(() => {
    if (owner !== who) return;
    opening = undefined;
    set({ failed: true });
  });
}

const read = () => state;
const watch = (notify: () => void) => {
  watchers.add(notify);
  return () => void watchers.delete(notify);
};
export function useMyMusic(pubkey: string | undefined): MyMusic {
  useEffect(() => void openMyMusic(pubkey), [pubkey]);
  return useSyncExternalStore(watch, read);
}

/* ---------- changing ---------- */

const writtenLists = () => ({
  liked: state.liked.map(written),
  playlists: state.playlists.map((list) => ({ ...list, tracks: list.tracks.map(written) })),
});

let writing: Promise<unknown> = Promise.resolve();
/** Writes the lists down, one write after another. */
function keep(part: Partial<Pick<MyMusic, 'liked' | 'playlists' | 'recent'>>): Promise<void> {
  if (!state.ready || owner === undefined) return Promise.reject(new Error(t('Could not save')));
  set(part);
  if (part.liked || part.playlists) {
    ledger = recordLists(ledger, writtenLists(), Date.now());
    listWatchers.forEach((notify) => notify());
  }
  return writeShelf();
}
function writeShelf(): Promise<void> {
  // The lists and their ledger in one piece: apart, a crash between them would look like a change.
  const shelf: Shelf = { owner: owner!, ...writtenLists(), recent: state.recent.map(written), ledger };
  const job = writing.catch(() => undefined).then(() => write('shelves', (store) => store.put(shelf)));
  writing = job;
  return job;
}

/* ---------- for the other devices ---------- */

const listWatchers = new Set<() => void>();
/** Tells when the person changed a like or a playlist here. */
export function onListsChanged(tell: () => void): () => void {
  listWatchers.add(tell);
  return () => void listWatchers.delete(tell);
}

/** An account's likes and playlists with their times; nothing while they aren't open. */
export const musicLedger = (pubkey: string): Ledger | undefined => (state.ready && owner === pubkey ? ledger : undefined);

/** Takes what changed on another device. */
export async function takeEntries(pubkey: string, entries: readonly (readonly [string, LedgerEntry])[]): Promise<void> {
  if (!musicLedger(pubkey)) return;
  const next = mergeEntries(ledger, entries, Date.now());
  if (next === ledger) return;
  ledger = next;
  const { liked, playlists } = listsOf(ledger);
  set({ liked: alive(liked), playlists: playlists.map((list) => ({ ...list, tracks: alive(list.tracks) })) });
  await writeShelf();
}

export const isLiked = ({ liked }: MyMusic, key: string): boolean => liked.some((track) => track.key === key);

export function toggleLiked(track: Track): Promise<void> {
  const liked = state.liked.filter(({ key }) => key !== track.key);
  return keep({ liked: liked.length < state.liked.length ? liked : [track, ...liked].slice(0, MAX_LIST) });
}

export async function createPlaylist(name: string, tracks: readonly Track[] = []): Promise<MyPlaylist> {
  const list: MyPlaylist = { id: crypto.randomUUID(), name: name.trim().slice(0, 100), made: Date.now(), tracks: [...tracks].slice(0, MAX_LIST) };
  await keep({ playlists: [list, ...state.playlists] });
  return list;
}
const changePlaylist = (id: string, change: (list: MyPlaylist) => MyPlaylist) => keep({ playlists: state.playlists.map((list) => (list.id === id ? change(list) : list)) });
export const renamePlaylist = (id: string, name: string) => changePlaylist(id, (list) => ({ ...list, name: name.trim().slice(0, 100) || list.name }));
export const deletePlaylist = (id: string) => keep({ playlists: state.playlists.filter((list) => list.id !== id) });
export const orderPlaylist = (id: string, tracks: Track[]) => changePlaylist(id, (list) => ({ ...list, tracks }));
export const addToMyPlaylist = (id: string, tracks: readonly Track[]) => changePlaylist(id, (list) => {
  const inside = new Set(list.tracks.map(({ key }) => key));
  return { ...list, tracks: [...list.tracks, ...tracks.filter(({ key }) => !inside.has(key))].slice(0, MAX_LIST) };
});

onHeard((track) => {
  if (track.talk || !state.ready || state.recent[0]?.key === track.key) return;
  // A song of an account that is no longer here stays out of the next one's list.
  const now = current(track);
  if (now) void keep({ recent: [now, ...state.recent.filter(({ key }) => key !== track.key)].slice(0, MAX_RECENT) }).catch(() => undefined);
});

const SOUND = /\.(?:mp3|m4a|m4b|aac|ogg|oga|opus|flac|wav|weba|aif|aiff)$/i;
export const isSong = (file: File): boolean => file.type.startsWith('audio/') || SOUND.test(file.name);

export interface AddResult { added: Track[]; known: number; failed: number }

/** Keeps files as songs on this device. One that can't be read doesn't stop the others. */
export async function addSongs(picked: readonly File[], onProgress?: (done: number, total: number) => void): Promise<AddResult> {
  const who = owner;
  if (!state.ready || who === undefined) throw new Error(t('Could not save'));
  const result: AddResult = { added: [], known: 0, failed: 0 };
  // Asked for once there is something to lose: the browser then doesn't clear it when space runs low.
  void navigator.storage?.persist?.().catch(() => undefined);
  let done = 0;
  for (const file of picked) {
    onProgress?.(done, picked.length);
    const same = [...files.values()].some((song) => song.owner === who && song.name === file.name && song.file.size === file.size);
    if (same) result.known++;
    else if (!isSong(file) || !file.size || file.size > MAX_SONG_BYTES) result.failed++;
    else {
      try {
        const tags = await readSong(file);
        // A copy, not a pointer to the person's file: that one may move or change.
        const song: DeviceSong = { ...tags, id: crypto.randomUUID(), owner: who, added: Date.now() + done, name: file.name, file: new Blob([await file.arrayBuffer()], { type: file.type || 'audio/mpeg' }) };
        await write('songs', (store) => store.put(song));
        if (owner !== who) return result;
        files.set(song.id, song);
        result.added.push(trackOfFile(song));
        set({ songs: songList() });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'QuotaExceededError') throw new Error(t('No room left on this device.'), { cause: error });
        result.failed++;
      }
    }
    done++;
  }
  return result;
}

export async function editSong(id: string, { title, artist, album }: Pick<SongTags, 'title' | 'artist' | 'album'>): Promise<void> {
  const song = files.get(id);
  if (!song) return;
  const changed: DeviceSong = { ...song, title: title.trim().slice(0, 200) || song.title, artist: artist?.trim().slice(0, 200) || undefined, album: album?.trim().slice(0, 200) || undefined };
  await write('songs', (store) => store.put(changed));
  files.set(id, changed);
  refresh();
}
export async function deleteSong(id: string): Promise<void> {
  await write('songs', (store) => store.delete(id));
  files.delete(id);
  refresh();
  const cover = covers.get(id);
  covers.delete(id);
  if (cover) URL.revokeObjectURL(cover);
  await keep({ liked: state.liked, playlists: state.playlists });
}
function refresh() {
  set({ songs: songList(), liked: alive(state.liked), recent: alive(state.recent), playlists: state.playlists.map((list) => ({ ...list, tracks: alive(list.tracks) })) });
  refreshTracks(current);
}
export const songOf = (track: Track): DeviceSong | undefined => track.file ? files.get(track.file) : undefined;
