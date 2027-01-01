/**
 * Nicknames and notes on all of the account's devices: in up to eight events encrypted to its own
 * key (kind 30078), so relays see only that something was saved, never about whom.
 */
import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';
import type { useNostr } from '@nostrify/react';
import { verifyEvent } from 'nostr-tools';

import { type ContactNotes, contactNotes, mergeContactNotes, readNote } from '@/lib/contactNotes';
import { SYNC_KIND } from '@/lib/settingsSync';
import { queryRelays } from '@/lib/social/queryRelays';

const PARTS = 8;
const NAMES = Array.from({ length: PARTS }, (_none, index) => `nostr.buzz/people/${index}`);
/** A part's text stays below what every relay takes once it is encrypted. */
const PART_BYTES = 36_000;

export interface ContactNotesWork {
  nostr: ReturnType<typeof useNostr>['nostr'];
  me: string;
  signer: NostrSigner;
  relays: string[];
  signal: AbortSignal;
}

/** Always the same part for a person, so a change touches one event. */
const partOf = (pubkey: string) => parseInt(pubkey.slice(-2), 16) % PARTS;
const write = (notes: ContactNotes) => JSON.stringify({ v: 1, people: Object.fromEntries([...notes].sort(([a], [b]) => (a < b ? -1 : 1))) });

/** Undefined for what this app can't read: it must not be written over then. */
function read(json: string): ContactNotes | undefined {
  try {
    const raw = JSON.parse(json) as { v?: unknown; people?: unknown } | null;
    if (raw?.v !== 1 || !raw.people || typeof raw.people !== 'object') return undefined;
    return new Map(Object.entries(raw.people).flatMap(([pubkey, value]) => { const entry = readNote(pubkey, value); return entry ? [entry] : []; }));
  } catch {
    return undefined;
  }
}

/** One account's sync for as long as the app is open. */
export class ContactNotesSync {
  /** What each event holds, as last read or sent. */
  private readonly known = new Map<string, { id: string; created: number; text: string }>();
  /** Something saved there can't be read, or the signer said no: nothing is written over it. */
  private blocked = false;

  constructor(private readonly work: ContactNotesWork) {}

  /** Takes what the other devices changed, then sends what changed here. */
  async run(): Promise<void> {
    if (!this.blocked && await this.pull()) await this.push();
  }

  /** False without an answer from a relay: what is saved there isn't known then. */
  private async pull(): Promise<boolean> {
    const { nostr, me, signer, relays, signal } = this.work;
    let answered = false;
    const events = await queryRelays(nostr, relays, [{ kinds: [SYNC_KIND], authors: [me], '#d': NAMES, limit: PARTS }], signal, { onAnswer: () => { answered = true; } });
    signal.throwIfAborted();
    const newest = new Map<string, NostrEvent>();
    for (const event of events) {
      const name = event.tags.find(([tag]) => tag === 'd')?.[1] ?? '';
      if (event.kind !== SYNC_KIND || event.pubkey !== me || !NAMES.includes(name)) continue;
      const other = newest.get(name);
      if (!other || event.created_at > other.created_at || (event.created_at === other.created_at && event.id < other.id)) newest.set(name, event);
    }
    for (const [name, event] of newest) {
      const known = this.known.get(name);
      if (known && (known.id === event.id || known.created > event.created_at)) continue;
      if (!verifyEvent(event)) continue;
      const people = read(await signer.nip44!.decrypt(me, event.content).catch(() => ''));
      signal.throwIfAborted();
      if (!people) {
        this.blocked = true;
        return false;
      }
      // First kept here: if that fails, the event is read again instead of being written over.
      mergeContactNotes(me, people);
      this.known.set(name, { id: event.id, created: event.created_at, text: write(people) });
    }
    return answered;
  }

  private async push(): Promise<void> {
    const { nostr, me, signer, relays, signal } = this.work;
    const all = [...contactNotes()];
    for (const [index, name] of NAMES.entries()) {
      const part = new Map(all.filter(([pubkey]) => partOf(pubkey) === index));
      const known = this.known.get(name);
      const text = write(part);
      if (known ? known.text === text : !part.size) continue;
      if (new TextEncoder().encode(text).length > PART_BYTES) throw new Error('Too many notes to sync');
      const content = await signer.nip44!.encrypt(me, text);
      signal.throwIfAborted();
      const created_at = Math.max(Math.floor(Date.now() / 1000), (known?.created ?? 0) + 1);
      const event = await signer.signEvent({ kind: SYNC_KIND, content, created_at, tags: [['d', name], ['alt', 'nostr.buzz nicknames (encrypted)']] });
      signal.throwIfAborted();
      await nostr.event(event, { relays, signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
      this.known.set(name, { id: event.id, created: created_at, text });
    }
  }
}
