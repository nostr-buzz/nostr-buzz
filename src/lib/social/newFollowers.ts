/**
 * Who started following the account, for the Notifications page.
 *
 * A follow is not an event of its own: it is a person's whole contact list (kind 3), published
 * again with one more name in it. Relays keep only the latest list, so "X followed you" can
 * only be told by remembering who already followed. This file keeps that memory on the device.
 *
 * The first look records everyone found as already following (no rows for them). After that,
 * a list from someone not yet remembered is a new follower, dated by that list.
 */

export interface FollowerRecord {
  /** Unix seconds of the newest contact list seen. The next look asks only for newer ones. */
  checked: number;
  /** Follower -> when they were first seen following (0: before this device kept track) and the list that showed it. */
  known: Record<string, { at: number; id: string }>;
}

export interface FollowerList {
  id: string;
  pubkey: string;
  created_at: number;
}

/** Enough for any account's first look; older followers drop out first. */
const MAX_KNOWN = 5000;
const HEX64 = /^[0-9a-f]{64}$/;

const storageKey = (owner: string) => `nostr-buzz:followers:${owner}`;

export function readFollowerRecord(owner: string): FollowerRecord | undefined {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey(owner)) ?? 'null');
    if (!value || typeof value !== 'object') return undefined;
    const { checked, known } = value as Partial<FollowerRecord>;
    if (!Number.isSafeInteger(checked) || !known || typeof known !== 'object') return undefined;
    return { checked: checked as number, known };
  } catch {
    return undefined;
  }
}

export function writeFollowerRecord(owner: string, record: FollowerRecord): void {
  try {
    localStorage.setItem(storageKey(owner), JSON.stringify(record));
  } catch {
    // Storage is full or blocked: new followers are worked out again next time.
  }
}

/**
 * Fold the contact lists a relay returned into the record. With no record yet, everyone found
 * counts as already following.
 */
export function noteFollowers(record: FollowerRecord | undefined, owner: string, lists: FollowerList[], now: number): FollowerRecord {
  const known = { ...record?.known };
  let checked = record?.checked ?? 0;
  for (const list of lists) {
    if (!HEX64.test(list.pubkey) || list.pubkey === owner || !Number.isSafeInteger(list.created_at)) continue;
    // A list dated in the future must not hide the real ones that follow it.
    const at = Math.min(list.created_at, now);
    checked = Math.max(checked, at);
    if (known[list.pubkey]) continue;
    known[list.pubkey] = { at: record ? at : 0, id: list.id };
  }
  const entries = Object.entries(known);
  if (entries.length <= MAX_KNOWN) return { checked: checked || now, known };
  entries.sort((a, b) => b[1].at - a[1].at);
  return { checked: checked || now, known: Object.fromEntries(entries.slice(0, MAX_KNOWN)) };
}

/** The followers to show, newest first: only those first seen after tracking began. */
export function newFollowers(record: FollowerRecord | undefined): { pubkey: string; at: number; id: string }[] {
  return Object.entries(record?.known ?? {})
    .filter(([, seen]) => seen.at > 0)
    .map(([pubkey, seen]) => ({ pubkey, ...seen }))
    .sort((a, b) => b.at - a.at);
}
