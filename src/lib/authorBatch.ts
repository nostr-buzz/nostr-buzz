import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import type { useNostr } from '@nostrify/react';

import { queryRelays } from '@/lib/social/queryRelays';

type Pool = ReturnType<typeof useNostr>['nostr'];
interface Asked { since?: number; found: (event: NostrEvent) => void; done: () => void }

const MAX_BATCH = 150;
const waiting = new WeakMap<Pool, Map<string, Map<string, Asked[]>>>();

/**
 * Asks for someone's profile together with everyone else's wanted in the same moment: a feed names
 * dozens of people, and a request for each kept the relays from answering anything else. `found` gets
 * each version as its relay sends it, so a name shows without waiting for the slower relays; the
 * promise ends at the first one, or when no relay has it.
 */
export function askAuthor(nostr: Pool, relays: string[], pubkey: string, since: number | undefined, found: (event: NostrEvent) => void): Promise<void> {
  return new Promise((done) => {
    let byRelays = waiting.get(nostr);
    if (!byRelays) waiting.set(nostr, byRelays = new Map());
    const key = JSON.stringify(relays);
    let batch = byRelays.get(key);
    if (!batch) {
      byRelays.set(key, batch = new Map());
      setTimeout(() => {
        byRelays.delete(key);
        const people = [...batch!];
        for (let at = 0; at < people.length; at += MAX_BATCH) void ask(nostr, relays, new Map(people.slice(at, at + MAX_BATCH)));
      }, 20);
    }
    batch.set(pubkey, [...(batch.get(pubkey) ?? []), { since, found, done }]);
  });
}

async function ask(nostr: Pool, relays: string[], people: Map<string, Asked[]>) {
  const fresh: string[] = [];
  const known: string[] = [];
  let oldest = Infinity;
  for (const [pubkey, asked] of people) {
    const since = Math.min(...asked.map((item) => item.since ?? 0));
    if (since) {
      known.push(pubkey);
      oldest = Math.min(oldest, since);
    } else fresh.push(pubkey);
  }
  const filters: NostrFilter[] = [
    ...(fresh.length ? [{ kinds: [0], authors: fresh, limit: fresh.length }] : []),
    ...(known.length ? [{ kinds: [0], authors: known, limit: known.length, since: oldest }] : []),
  ];
  await queryRelays(nostr, relays, filters, new AbortController().signal, {
    grace: 800, max: 3000,
    onEvents: (events) => {
      for (const event of events) for (const asked of people.get(event.pubkey) ?? []) {
        asked.found(event);
        asked.done();
      }
    },
  });
  for (const asked of people.values()) for (const { done } of asked) done();
}
