/**
 * Likes and playlists on all of someone's devices: in a few events encrypted to their own key
 * (kind 30078), so relays see only that something was saved.
 */
import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';
import type { useNostr } from '@nostrify/react';
import { verifyEvent } from 'nostr-tools';

import { markOf, MAX_PARTS, type Part, partsOf, readPart, writePart } from '@/lib/media/musicLedger';
import { musicLedger, openMyMusic, takeEntries } from '@/lib/media/myMusic';
import { SYNC_KIND } from '@/lib/settingsSync';
import { queryRelays } from '@/lib/social/queryRelays';

const D = 'nostr.buzz/music/';
const NAMES = Array.from({ length: MAX_PARTS }, (_none, index) => `${D}${index}`);

export interface MusicSyncWork {
  nostr: ReturnType<typeof useNostr>['nostr'];
  me: string;
  signer: NostrSigner;
  relays: string[];
  signal: AbortSignal;
}

/** The part each event holds, as last read or sent. */
interface Known { id: string; created: number; part: Part }

/** One account's sync for as long as the app is open. */
export class MusicSync {
  private readonly known = new Map<string, Known>();
  /** Something saved there can't be read, or the signer said no: nothing is written over it. */
  private blocked = false;

  constructor(private readonly work: MusicSyncWork) {}

  /** Takes what the other devices changed, then sends what changed here. */
  async run(): Promise<void> {
    if (this.blocked) return;
    const { me, signal } = this.work;
    await openMyMusic(me);
    signal.throwIfAborted();
    // Without its own music read, this device would look empty; without an answer, the relays would.
    if (!musicLedger(me) || !await this.pull() || this.blocked) return;
    await this.push();
  }

  private async pull(): Promise<boolean> {
    const { nostr, me, signer, relays, signal } = this.work;
    let answered = false;
    const events = await queryRelays(nostr, relays, [{ kinds: [SYNC_KIND], authors: [me], '#d': NAMES, limit: MAX_PARTS }], signal, { onAnswer: () => { answered = true; } });
    signal.throwIfAborted();
    const newest = new Map<string, NostrEvent>();
    for (const event of events) {
      const name = event.tags.find(([key]) => key === 'd')?.[1] ?? '';
      if (event.kind !== SYNC_KIND || event.pubkey !== me || !NAMES.includes(name)) continue;
      const other = newest.get(name);
      if (!other || event.created_at > other.created_at || (event.created_at === other.created_at && event.id < other.id)) newest.set(name, event);
    }
    for (const [name, event] of newest) {
      const known = this.known.get(name);
      if (known && (known.id === event.id || known.created > event.created_at)) continue;
      if (!verifyEvent(event)) continue;
      let part: Part | undefined;
      try {
        part = readPart(await signer.nip44!.decrypt(me, event.content));
      } catch {
        part = undefined;
      }
      signal.throwIfAborted();
      if (!part) {
        this.blocked = true;
        return false;
      }
      this.known.set(name, { id: event.id, created: event.created_at, part });
      await takeEntries(me, part.entries);
    }
    return answered;
  }

  private async push(): Promise<void> {
    const { nostr, me, signer, relays, signal } = this.work;
    const ledger = musicLedger(me);
    if (!ledger || (!ledger.size && !this.known.size)) return;
    const parts = partsOf(ledger, Math.max(1, ...[...this.known.values()].map(({ part }) => part.of)));
    for (const [index, part] of parts.entries()) {
      const name = NAMES[index];
      const known = this.known.get(name);
      if (known ? markOf(known.part) === markOf(part) : !part.entries.length) continue;
      const content = await signer.nip44!.encrypt(me, writePart(part));
      signal.throwIfAborted();
      const created_at = Math.max(Math.floor(Date.now() / 1000), (known?.created ?? 0) + 1);
      const event = await signer.signEvent({ kind: SYNC_KIND, content, created_at, tags: [['d', name], ['alt', 'nostr.buzz music (encrypted)']] });
      signal.throwIfAborted();
      await nostr.event(event, { relays, signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
      this.known.set(name, { id: event.id, created: created_at, part });
    }
  }
}
