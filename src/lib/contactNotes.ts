/**
 * Nicknames and notes: the user's own words about people. They are for this account's eyes only:
 * kept on the device (encrypted while the app lock is on) and sent to the account's other devices
 * encrypted to its own key (contactNotesSync.ts). Nothing the user sends or shares carries them.
 */
import { setNicknames } from '@/lib/nicknames';
import { privateStore } from '@/lib/privateStore';

export const MAX_NICKNAME = 60;
export const MAX_NOTE = 500;
/** How long a removal is remembered, so it also reaches a device that was away. */
const YEAR = 365 * 86_400_000;

export interface ContactNote {
  /** Milliseconds, when it last changed. Without a name, a note and a check it was removed. */
  at: number;
  name?: string;
  note?: string;
  /** Milliseconds, when the user compared codes with them (contactCheck.ts). */
  checked?: number;
}
export type ContactNotes = ReadonlyMap<string, ContactNote>;

const NONE: ContactNotes = new Map();
const key = (owner: string) => `nostr-buzz:contact-notes:${owner}`;
const listeners = new Set<() => void>();
let owner: string | undefined;
let notes: ContactNotes = NONE;

/** One saved entry, checked; undefined for anything else. */
export function readNote(pubkey: unknown, value: unknown): [string, ContactNote] | undefined {
  if (typeof pubkey !== 'string' || !/^[0-9a-f]{64}$/.test(pubkey) || !value || typeof value !== 'object') return undefined;
  const { at, name, note, checked } = value as Record<string, unknown>;
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return undefined;
  const text = (item: unknown, max: number) => (typeof item === 'string' && item.trim() ? item.trim().slice(0, max) : undefined);
  const clean = { name: text(name, MAX_NICKNAME), note: text(note, MAX_NOTE) };
  const when = typeof checked === 'number' && Number.isFinite(checked) && checked > 0 ? checked : undefined;
  return [pubkey, { at, ...(clean.name && { name: clean.name }), ...(clean.note && { note: clean.note }), ...(when && { checked: when }) }];
}

function load(of: string): ContactNotes {
  try {
    const saved: unknown = JSON.parse(privateStore.getItem(key(of)) ?? '{}');
    return new Map(Object.entries(saved ?? {}).flatMap(([pubkey, value]) => { const entry = readNote(pubkey, value); return entry ? [entry] : []; }));
  } catch {
    return NONE;
  }
}

function show(next: ContactNotes): void {
  notes = next;
  setNicknames(new Map([...next].flatMap(([pubkey, { name }]) => (name ? [[pubkey, name] as const] : []))));
  for (const listener of listeners) listener();
}

/** Throws when it can't be saved, so nothing is shown that would be gone after a reload. */
function keep(of: string, next: ContactNotes): void {
  const now = Date.now();
  const kept = new Map([...next].filter(([, { at, name, note, checked }]) => name || note || checked || at > now - YEAR));
  privateStore.setItem(key(of), JSON.stringify(Object.fromEntries(kept)));
  if (of === owner) show(kept);
}

/** Shows this account's nicknames, or none. */
export function openContactNotes(of: string | undefined): void {
  if (of === owner) return;
  owner = of;
  show(of ? load(of) : NONE);
}

export const contactNotes = () => notes;
export function subscribeContactNotes(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function change(of: string, pubkey: string, patch: Partial<Omit<ContactNote, 'at'>>): void {
  // Read again: another tab may have written since.
  const saved = load(of);
  const before = saved.get(pubkey);
  const entry = readNote(pubkey, { ...before, ...patch, at: Math.max(Date.now(), (before?.at ?? 0) + 1) });
  if (entry) keep(of, new Map(saved).set(...entry));
}

export const setContactNote = (of: string, pubkey: string, name: string, note: string) => change(of, pubkey, { name, note });

/** The user compared codes with this person, or takes that back. */
export const setContactChecked = (of: string, pubkey: string, on: boolean) => change(of, pubkey, { checked: on ? Date.now() : undefined });

/** Takes entries from another device: for each person the newer one stays. */
export function mergeContactNotes(of: string, entries: ContactNotes): void {
  const saved = load(of);
  const newer = [...entries].filter(([pubkey, { at }]) => at > (saved.get(pubkey)?.at ?? 0));
  if (newer.length) keep(of, new Map([...saved, ...newer]));
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (owner && event.key === key(owner)) show(load(owner));
  });
}
