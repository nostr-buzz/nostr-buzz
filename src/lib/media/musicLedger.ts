/**
 * Liked songs and playlists as separate entries, each with the time it last changed, so the lists
 * of two devices merge without losing what either added. A removed entry leaves a mark behind,
 * which takes it off the other devices too.
 */
import { isTrack, type Track } from '@/lib/media/player';
import { sanitizeUrl } from '@/lib/sanitize';

export interface MyPlaylist {
  id: string;
  name: string;
  made: number;
  tracks: Track[];
}
export interface Lists { liked: Track[]; playlists: MyPlaylist[] }

/** A song at its place in a list (lower comes first), or a playlist's own name. */
type SongValue = { p: number; t: Track };
type ListValue = { name: string; made: number };
export interface LedgerEntry {
  /** Milliseconds, when it last changed. */
  at: number;
  /** Null once it was removed. */
  v: SongValue | ListValue | null;
}
/**
 * By id: `l|<song>` for a liked one, `p|<playlist>` for a playlist, `s|<playlist>|<song>` for a song in it.
 */
export type Ledger = ReadonlyMap<string, LedgerEntry>;

export const MAX_LIST = 500;
/** What was here before anything was synced counts as older than every change. */
export const BEFORE = 1;
const STEP = 1024;
const YEAR = 365 * 86_400_000;

const LIKED = 'l|';
const listId = (id: string) => `p|${id}`;
const inList = (id: string) => `s|${id}|`;
/** The playlist an entry of a song belongs to. */
const listOf = (id: string) => (id.startsWith('s|') ? id.slice(2, id.indexOf('|', 2)) : undefined);
const isSongValue = (value: LedgerEntry['v'] | undefined): value is SongValue => !!value && 'p' in value;
const isListValue = (value: LedgerEntry['v'] | undefined): value is ListValue => !!value && 'name' in value;

/** Songs from files exist on one device only: their entries stay there. */
export const staysHere = (id: string): boolean => /^(?:l\||s\|[^|]*\|)file:/.test(id);

interface Place { id: string; p: number }
const before = (a: Place, b: Place) => a.p < b.p || (a.p === b.p && a.id < b.id);

/** Places for songs in this order. As few as possible change, so moving one song is one change. */
function placesFor(ids: readonly string[], placeOf: (id: string) => number | undefined): number[] {
  // The longest run already in order keeps its places.
  const known = ids.map((id) => ({ id, p: placeOf(id) }));
  const tails: number[] = [];
  const previous = new Array<number>(ids.length).fill(-1);
  known.forEach(({ id, p }, index) => {
    if (p === undefined) return;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (before(known[tails[middle]] as Place, { id, p })) low = middle + 1;
      else high = middle;
    }
    previous[index] = low > 0 ? tails[low - 1] : -1;
    tails[low] = index;
  });
  const places: (number | undefined)[] = new Array<number | undefined>(ids.length).fill(undefined);
  for (let index = tails.at(-1) ?? -1; index >= 0; index = previous[index]) places[index] = known[index].p;
  // The rest go evenly between their neighbours.
  for (let start = 0; start < places.length; start++) {
    if (places[start] !== undefined) continue;
    let end = start;
    while (end < places.length && places[end] === undefined) end++;
    const low = places[start - 1];
    const high = places[end];
    const step = low !== undefined && high !== undefined ? (high - low) / (end - start + 1) : STEP;
    // No room left between two songs: the whole list gets new places.
    if (step < 1e-6) return ids.map((_id, index) => (index + 1) * STEP);
    for (let index = start; index < end; index++) places[index] = low === undefined && high !== undefined ? high - step * (end - index) : (low ?? 0) + step * (index - start + 1);
    start = end;
  }
  return places as number[];
}

/** The lists as the entries say. */
export function listsOf(ledger: Ledger): Lists {
  const songs = new Map<string, (Place & { t: Track })[]>();
  const playlists: MyPlaylist[] = [];
  for (const [id, { v }] of ledger) {
    if (isListValue(v)) playlists.push({ id: id.slice(2), name: v.name, made: v.made, tracks: [] });
    if (!isSongValue(v)) continue;
    const list = listOf(id) ?? LIKED;
    const inside = songs.get(list);
    if (inside) inside.push({ id, p: v.p, t: v.t });
    else songs.set(list, [{ id, p: v.p, t: v.t }]);
  }
  const ordered = (list: string) => (songs.get(list) ?? []).sort((a, b) => (before(a, b) ? -1 : 1)).slice(0, MAX_LIST).map(({ t }) => t);
  playlists.sort((a, b) => b.made - a.made || (a.id < b.id ? -1 : 1));
  return { liked: ordered(LIKED), playlists: playlists.map((list) => ({ ...list, tracks: ordered(list.id) })) };
}

/** The entries after the person changed their lists to these. What stayed the same keeps its time. */
export function recordLists(ledger: Ledger, lists: Lists, now: number): Ledger {
  const next = new Map(ledger);
  const put = (id: string, v: LedgerEntry['v']) => {
    if (!v && staysHere(id)) next.delete(id);
    else next.set(id, { at: Math.max(now, (ledger.get(id)?.at ?? 0) + 1), v });
  };
  const songs = (prefix: string, tracks: readonly Track[], shown: readonly Track[]) => {
    const byId = new Map(tracks.map((track) => [prefix + track.key, track]));
    const ids = [...byId.keys()];
    const valueOf = (id: string) => { const value = ledger.get(id)?.v; return isSongValue(value) ? value : undefined; };
    const places = placesFor(ids, (id) => valueOf(id)?.p);
    ids.forEach((id, index) => {
      const value = valueOf(id);
      if (value?.p !== places[index]) put(id, { p: places[index], t: value?.t ?? byId.get(id)! });
    });
    // Only what was on show can have been taken out.
    for (const { key } of shown) if (!byId.has(prefix + key)) put(prefix + key, null);
  };
  const last = listsOf(ledger);
  songs(LIKED, lists.liked, last.liked);
  const here = new Set(lists.playlists.map(({ id }) => id));
  for (const { id, name, made, tracks } of lists.playlists) {
    const value = ledger.get(listId(id))?.v;
    if (!isListValue(value) || value.name !== name) put(listId(id), { name, made });
    songs(inList(id), tracks, last.playlists.find((list) => list.id === id)?.tracks ?? []);
  }
  for (const { id } of last.playlists) if (!here.has(id)) put(listId(id), null);
  return tidy(next, now);
}

/** Without the songs of removed playlists, and without marks everyone has long seen. */
function tidy(ledger: Map<string, LedgerEntry>, now: number): Ledger {
  for (const [id, { at, v }] of ledger) {
    const list = listOf(id);
    const removed = list !== undefined && ledger.get(listId(list))?.v === null;
    if (removed || (!v && at < now - YEAR)) ledger.delete(id);
  }
  return ledger;
}

/** Takes entries from another device: for each, the newer one stays. The same ledger when none was newer. */
export function mergeEntries(ledger: Ledger, entries: Iterable<readonly [string, LedgerEntry]>, now: number): Ledger {
  let next: Map<string, LedgerEntry> | undefined;
  const placeOf = (v: LedgerEntry['v']) => (isSongValue(v) ? v.p : 0);
  for (const [id, entry] of entries) {
    const here = ledger.get(id);
    // Of two equally old ones, both devices pick the same.
    if (here && (here.at > entry.at || (here.at === entry.at && placeOf(here.v) >= placeOf(entry.v)))) continue;
    (next ??= new Map(ledger)).set(id, entry);
  }
  return next ? tidy(next, now) : ledger;
}

/* ---------- in events ---------- */

export const MAX_PARTS = 32;
/** A part's text stays below what every relay takes once it is encrypted. */
const PART_BYTES = 36_000;

export interface Part { of: number; entries: [string, LedgerEntry][] }

/** Which part an entry is in: always the same one, so a change touches one event. */
function partOf(id: string, of: number): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index++) hash = Math.imul(hash ^ id.charCodeAt(index), 0x01000193);
  return (hash >>> 0) % of;
}

export const writePart = ({ of, entries }: Part): string => JSON.stringify({ v: 1, of, entries: entries.map(([id, { at, v }]) => [id, at, v]) });

/** What goes to the other devices, in as many parts as it needs, and at least `atLeast`. */
export function partsOf(ledger: Ledger, atLeast = 1): Part[] {
  const entries = [...ledger].filter(([id]) => !staysHere(id)).sort(([a], [b]) => (a < b ? -1 : 1));
  const encoder = new TextEncoder();
  for (let of = Math.max(1, atLeast); ; of *= 2) {
    const parts = Array.from({ length: of }, (): Part => ({ of, entries: [] }));
    for (const entry of entries) parts[partOf(entry[0], of)].entries.push(entry);
    if (parts.every((part) => encoder.encode(writePart(part)).length <= PART_BYTES)) return parts;
    if (of >= MAX_PARTS) throw new Error('Too much music to sync');
  }
}

/** The same for two parts that say the same. */
export const markOf = ({ of, entries }: Part): string =>
  `${of}\n${entries.map(([id, { at, v }]) => `${id} ${at} ${isSongValue(v) ? v.p : v ? '+' : '-'}`).sort().join('\n')}`;

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' ? value.slice(0, max) : undefined);

function readTrack(value: unknown, key: string): Track | undefined {
  if (!isTrack(value) || value.file !== undefined || value.key !== key || key.length > 500) return undefined;
  const src = sanitizeUrl(value.src);
  if (!src || src.length > 2000 || value.to.length > 1000 || !/^(?:[0-9a-f]{64})?$/.test(value.pubkey)) return undefined;
  return {
    key, src, title: value.title.slice(0, 200), pubkey: value.pubkey, to: value.to,
    artist: text(value.artist, 200), image: sanitizeUrl(value.image),
    duration: typeof value.duration === 'number' && value.duration > 0 ? value.duration : undefined,
    talk: value.talk === true || undefined,
  };
}

/** Undefined for what this app can't read: it must not be written over then. */
export function readPart(json: string): Part | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!isObject(raw) || raw.v !== 1 || !Array.isArray(raw.entries) || typeof raw.of !== 'number' || !Number.isInteger(raw.of) || raw.of < 1 || raw.of > MAX_PARTS || (raw.of & (raw.of - 1)) !== 0) return undefined;
  const entries = raw.entries.flatMap((item: unknown): [string, LedgerEntry][] => {
    if (!Array.isArray(item)) return [];
    const [id, at, v] = item as unknown[];
    if (typeof id !== 'string' || typeof at !== 'number' || !Number.isFinite(at) || at < BEFORE || staysHere(id)) return [];
    const song = /^(?:l\||s\|[^|]{1,64}\|)(.+)$/s.exec(id)?.[1];
    if (!song && !/^p\|[^|]{1,64}$/.test(id)) return [];
    if (v === null) return [[id, { at, v }]];
    if (!isObject(v)) return [];
    if (song) {
      const track = readTrack(v.t, song);
      return track && typeof v.p === 'number' && Number.isFinite(v.p) ? [[id, { at, v: { p: v.p, t: track } }]] : [];
    }
    const name = text(v.name, 100);
    return name && typeof v.made === 'number' && Number.isFinite(v.made) ? [[id, { at, v: { name, made: v.made } }]] : [];
  });
  return { of: raw.of, entries };
}
