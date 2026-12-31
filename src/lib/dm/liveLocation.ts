/**
 * Live location: a place that moves, shared in a chat for up to an hour. See NIP.md.
 *
 * It starts as an ordinary map link with `["live-location", "<end>"]`. Each move is a note (kind 9491)
 * with `["live-location", "<message id>"]` and a `geo:` URI; one without a place says it stopped.
 */
import type { LatLon } from '@/lib/geohash';
import { isLocationMessage } from '@/lib/location';
import { DM_KIND, type Rumor } from '@/lib/dm/types';
import { privateStore } from '@/lib/privateStore';

const LIVE = 'live-location';

/** The longest share. A longer one from another app ends here too. */
export const LIVE_SECONDS = 60 * 60;

export const liveTag = (until: number): string[] => [LIVE, String(until)];

const tagOf = (message: Pick<Rumor, 'tags'>, name: string) => message.tags.find(([tag]) => tag === name)?.[1];

/** When this message's live location ends (Unix seconds); undefined for any other message. */
export function liveUntil(message: Pick<Rumor, 'kind' | 'tags' | 'content'> & Partial<Pick<Rumor, 'created_at'>>): number | undefined {
  if (message.kind !== DM_KIND.chat) return undefined;
  const value = tagOf(message, LIVE);
  if (!value || !/^\d{9,11}$/.test(value) || !isLocationMessage(message.content)) return undefined;
  return message.created_at === undefined ? Number(value) : Math.min(Number(value), message.created_at + LIVE_SECONDS);
}

export interface LivePlace {
  place: LatLon;
  /** Meters. */
  accuracy?: number;
}

export function liveNote(to: string, messageId: string, until: number, at: LivePlace | undefined): Pick<Rumor, 'tags' | 'content'> {
  return {
    content: at ? `geo:${at.place.lat.toFixed(5)},${at.place.lon.toFixed(5)}${at.accuracy === undefined ? '' : `;u=${Math.round(at.accuracy)}`}` : '',
    tags: [['p', to], [LIVE, messageId], ['alt', at ? 'Live location update' : 'Live location stopped'], ['expiration', String(until)]],
  };
}

/** The message a live location note is about; undefined for anything else. */
export function liveNoteId(note: Pick<Rumor, 'kind' | 'tags'>): string | undefined {
  if (note.kind !== DM_KIND.read) return undefined;
  const id = tagOf(note, LIVE);
  return id && /^[0-9a-f]{64}$/.test(id) ? id : undefined;
}

function readPlace(content: string): LivePlace | undefined {
  const match = /^geo:(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)(?:;u=(\d{1,7}))?$/.exec(content);
  if (!match) return undefined;
  const place = { lat: Number(match[1]), lon: Number(match[2]) };
  if (Math.abs(place.lat) > 90 || Math.abs(place.lon) > 180) return undefined;
  return { place, ...(match[3] && { accuracy: Number(match[3]) }) };
}

/* ------------------------------- where they are ------------------------------ */

export interface LiveState {
  last?: LivePlace;
  /** When that place was sent (Unix seconds). */
  at: number;
  stopped: boolean;
}

/** A note counts only for a message of the same author, so both are in the key. */
const keyOf = (messageId: string, author: string) => `${messageId}:${author}`;
let states: ReadonlyMap<string, LiveState> = new Map();
const stateListeners = new Set<() => void>();

export function noteLive(note: Rumor): void {
  const id = liveNoteId(note);
  if (!id || note.created_at > Date.now() / 1000 + 120) return;
  const key = keyOf(id, note.pubkey);
  const before = states.get(key);
  const last = readPlace(note.content);
  if (last ? before && before.at >= note.created_at : before?.stopped || note.content) return;
  const next: LiveState = last
    ? { last, at: note.created_at, stopped: before?.stopped ?? false }
    : { last: before?.last, at: before?.at ?? note.created_at, stopped: true };
  states = new Map(states).set(key, next);
  for (const listener of stateListeners) listener();
}

export const liveStates = {
  subscribe(listener: () => void) {
    stateListeners.add(listener);
    return () => { stateListeners.delete(listener); };
  },
  getSnapshot: () => states,
  of: (all: ReadonlyMap<string, LiveState>, message: Pick<Rumor, 'id' | 'pubkey'>) => all.get(keyOf(message.id, message.pubkey)),
};

/* ----------------------------- shared from here ------------------------------ */

/** A live location this device sends. */
export interface LiveShare {
  /** The message that started it. */
  id: string;
  chat: string;
  until: number;
}

const NONE: readonly LiveShare[] = [];
const shares = new Map<string, readonly LiveShare[]>();
const shareListeners = new Set<() => void>();
const storageKey = (owner: string) => `nostr-buzz:live-location:${owner}`;

function loadShares(owner: string): readonly LiveShare[] {
  try {
    const saved: unknown = JSON.parse(privateStore.getItem(storageKey(owner)) ?? '[]');
    if (!Array.isArray(saved)) return NONE;
    return saved.filter((item): item is LiveShare => typeof item?.id === 'string' && typeof item.chat === 'string'
      && typeof item.until === 'number' && item.until > Date.now() / 1000);
  } catch {
    return NONE;
  }
}

function saveShares(owner: string, next: readonly LiveShare[]) {
  shares.set(owner, next);
  try {
    if (next.length) privateStore.setItem(storageKey(owner), JSON.stringify(next));
    else privateStore.removeItem(storageKey(owner));
  } catch {
    // Storage blocked: it goes on until the app closes.
  }
  for (const listener of shareListeners) listener();
}

export const liveShares = {
  subscribe(listener: () => void) {
    shareListeners.add(listener);
    return () => { shareListeners.delete(listener); };
  },
  get(owner: string | undefined): readonly LiveShare[] {
    if (!owner) return NONE;
    let list = shares.get(owner);
    if (!list) shares.set(owner, (list = loadShares(owner)));
    return list;
  },
  add(owner: string, share: LiveShare) {
    saveShares(owner, [...liveShares.get(owner).filter(({ id }) => id !== share.id), share]);
  },
  remove(owner: string, id: string) {
    const list = liveShares.get(owner);
    if (list.some((share) => share.id === id)) saveShares(owner, list.filter((share) => share.id !== id));
  },
};
