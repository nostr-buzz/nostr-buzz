import type { NostrEvent } from '@nostrify/nostrify';

/**
 * Short melodies for a five-hole ocarina (kind 1853, NIP-LZ). An event holds only notes, no sound:
 * `lib/media/ocarina` plays them.
 */
export const OCARINA = 1853;
export const LOWEST = 71;
export const HIGHEST = 89;
export const MIN_NOTES = 3;
export const MAX_NOTES = 16;
export const LENGTHS = [0.5, 1, 1.5, 2, 3, 4] as const;
export const SLOWEST = 40;
export const FASTEST = 220;
export const USUAL_SPEED = 100;
const MAX_TITLE = 40;
const HEX64 = /^[0-9a-f]{64}$/;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export interface SongNote { midi: number; beats: number }
export interface OcarinaSong {
  notes: SongNote[];
  bpm: number;
  title?: string;
  /** The event it answers, or was made from. */
  source?: { id: string; pubkey?: string; kind?: number };
}

/** The five buttons of the ocarina, from low to high: A, down, right, left, up. */
export const BUTTONS = [74, 77, 81, 83, 86] as const;
/** Where a note stands on a staff with one line for each button, 0 for the lowest. */
export function staffStep(midi: number): number {
  const below = BUTTONS.findLastIndex((button) => button <= midi);
  if (below < 0) return (midi - BUTTONS[0]) / 3;
  const next = BUTTONS[below + 1];
  return below + (midi - BUTTONS[below]) / (next ? next - BUTTONS[below] : 3);
}

export const noteName = (midi: number): string => `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
export const songSeconds = ({ notes, bpm }: Pick<OcarinaSong, 'notes' | 'bpm'>): number => notes.reduce((sum, note) => sum + note.beats, 0) * 60 / bpm;

function readNote(midi: string | undefined, beats: string | undefined): SongNote | undefined {
  const note = { midi: Number(midi), beats: Number(beats) };
  return midi && beats && Number.isInteger(note.midi) && note.midi >= LOWEST && note.midi <= HIGHEST && LENGTHS.some((length) => length === note.beats) ? note : undefined;
}

export function readSong(event: Pick<NostrEvent, 'kind' | 'tags'>): OcarinaSong | undefined {
  if (event.kind !== OCARINA) return undefined;
  const tag = (name: string) => event.tags.find(([key]) => key === name);
  const written = event.tags.filter(([name]) => name === 'note');
  const notes = written.flatMap(([, midi, beats]) => readNote(midi, beats) ?? []);
  if (notes.length !== written.length || notes.length < MIN_NOTES || notes.length > MAX_NOTES) return undefined;
  const speed = tag('bpm')?.[1]?.trim();
  const bpm = speed && Number.isFinite(Number(speed)) ? Math.min(FASTEST, Math.max(SLOWEST, Math.round(Number(speed)))) : USUAL_SPEED;
  const [, id, , named] = tag('e') ?? [];
  const pubkey = [named, tag('p')?.[1]].find((key) => HEX64.test(key ?? ''));
  const kind = Number(tag('k')?.[1] || NaN);
  return {
    notes, bpm, title: [...tag('title')?.[1]?.trim() ?? ''].slice(0, MAX_TITLE).join('') || undefined,
    source: HEX64.test(id ?? '') ? { id, pubkey, kind: Number.isInteger(kind) && kind >= 0 && kind <= 65_535 ? kind : undefined } : undefined,
  };
}

/** The song while it is being written, as one line: "100|74:1,81:0.5". */
export function readDraft(value: string): Pick<OcarinaSong, 'notes' | 'bpm'> {
  const [speed, notes = ''] = value.split('|');
  const bpm = Number(speed);
  return {
    bpm: Number.isInteger(bpm) && bpm >= SLOWEST && bpm <= FASTEST ? bpm : USUAL_SPEED,
    notes: notes.split(',').flatMap((note) => { const [midi, beats] = note.split(':'); return readNote(midi, beats) ?? []; }).slice(0, MAX_NOTES),
  };
}
export const draftLine = ({ notes, bpm }: Pick<OcarinaSong, 'notes' | 'bpm'>): string => `${bpm}|${notes.map((note) => `${note.midi}:${note.beats}`).join(',')}`;

/** `answers` is the event the song belongs with. */
export function songTags({ notes, bpm }: Pick<OcarinaSong, 'notes' | 'bpm'>, title: string | undefined, answers?: Pick<NostrEvent, 'id' | 'pubkey' | 'kind'>): string[][] {
  const name = [...title?.trim() ?? ''].slice(0, MAX_TITLE).join('').trim();
  return [
    ...notes.map((note) => ['note', String(note.midi), String(note.beats)]), ['bpm', String(bpm)], ...(name ? [['title', name]] : []),
    ...(answers ? [['e', answers.id, '', answers.pubkey], ['p', answers.pubkey], ['k', String(answers.kind)]] : []),
    ['alt', `Ocarina song${name ? ` "${name}"` : ''}: ${notes.map((note) => noteName(note.midi)).join(' ')}`],
  ];
}
