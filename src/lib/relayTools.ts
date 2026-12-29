import type { NostrEvent, NostrFilter, NostrSigner } from '@nostrify/nostrify';
import type { useNostr } from '@nostrify/react';
import { verifyEvent } from 'nostr-tools';

import { fetchRelayInfo } from '@/lib/relayInfo';
import { signedToken } from '@/lib/serverTime';

type Pool = ReturnType<typeof useNostr>['nostr'];

const PAGE = 500;
/** More than this many events are left for the next run. */
const MAX_EVENTS = 20_000;
/** Told only to one relay, about one moment, or meant for someone else's eyes: not copied. */
const NOT_COPIED = new Set([4, 13, 62, 1059, 22242, 27235, 28934, 28936]);

/**
 * Everything a relay has for a filter, a page at a time. A relay may say whether it has more
 * (NIP-67); one that doesn't is asked again until nothing new comes.
 */
export async function fetchAll(nostr: Pool, relay: string, filter: NostrFilter, signal: AbortSignal): Promise<NostrEvent[]> {
  const found = new Map<string, NostrEvent>();
  let until = filter.until;
  while (found.size < MAX_EVENTS) {
    const page = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
    let oldest = Infinity;
    let added = 0;
    let hints: unknown;
    for await (const message of nostr.relay(relay).req([{ ...filter, limit: PAGE, ...(until === undefined ? {} : { until }) }], { signal: page })) {
      if (message[0] === 'EVENT') {
        const event = message[2];
        if (!found.has(event.id)) added++;
        found.set(event.id, event);
        oldest = Math.min(oldest, event.created_at);
      } else {
        // The library's type stops at the subscription's name.
        hints = (message as readonly unknown[])[2];
        break;
      }
    }
    const says = (hint: string) => Array.isArray(hints) && hints.includes(hint);
    if (says('finish') || oldest === Infinity || (!added && !says('more'))) break;
    // Others may share the last second, unless that second was just asked for alone.
    until = added && oldest !== until ? oldest : oldest - 1;
  }
  return [...found.values()];
}

/** Compares what we know with what a relay has, by fingerprints instead of the events themselves (NIP-77). */
async function compare(relay: string, me: string, known: Iterable<NostrEvent>, signer: NostrSigner, signal: AbortSignal) {
  const [{ Relay }, { Negentropy, NegentropyStorageVector }] = await Promise.all([import('nostr-tools/relay'), import('nostr-tools/nip77')]);
  const storage = new NegentropyStorageVector();
  for (const event of known) storage.insert(event.created_at, event.id);
  storage.seal();
  const negentropy = new Negentropy(storage);
  const connection = new Relay(relay);
  connection.onauth = async (template) => {
    const event = await signer.signEvent(template);
    if (!verifyEvent(event)) throw new Error('Bad signature');
    return event;
  };
  await connection.connect();
  const lacks = new Set<string>();
  const extra = new Set<string>();
  const limit = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  try {
    await new Promise<void>((resolve, reject) => {
      limit.addEventListener('abort', () => reject(new Error('Too slow')), { once: true });
      const filter = { authors: [me] };
      const subscription = connection.prepareSubscription([filter], { label: 'compare' });
      subscription.oncustom = ([type, , payload]) => {
        if (type !== 'NEG-MSG' || typeof payload !== 'string') return reject(new Error('Refused'));
        try {
          const next = negentropy.reconcile(payload, (id) => lacks.add(id), (id) => extra.add(id));
          if (next === null) return resolve();
          connection.send(JSON.stringify(['NEG-MSG', subscription.id, next])).catch(reject);
        } catch (error) {
          reject(error instanceof Error ? error : new Error('Unreadable answer'));
        }
      };
      connection.send(JSON.stringify(['NEG-OPEN', subscription.id, filter, negentropy.initiate()])).catch(reject);
    });
  } finally {
    connection.close();
  }
  return { lacks, extra };
}

const addressOf = (event: NostrEvent): string | undefined => {
  const { kind, pubkey, tags } = event;
  if (kind >= 30000 && kind < 40000) return `${kind}:${pubkey}:${tags.find(([name]) => name === 'd')?.[1] ?? ''}`;
  return kind === 0 || kind === 3 || (kind >= 10000 && kind < 20000) ? `${kind}:${pubkey}:` : undefined;
};

/** What is worth copying: nothing deleted, expired, replaced by a newer version or meant for one relay. */
export function copyable(events: Iterable<NostrEvent>, now: number): NostrEvent[] {
  const all = [...events];
  const deleted = new Set<string>();
  const deletedAddresses = new Map<string, number>();
  for (const event of all) {
    if (event.kind !== 5) continue;
    for (const [name, value = ''] of event.tags) {
      if (name === 'e') deleted.add(value);
      if (name === 'a') deletedAddresses.set(value, Math.max(event.created_at, deletedAddresses.get(value) ?? 0));
    }
  }
  const newest = new Map<string, NostrEvent>();
  for (const event of all) {
    if (NOT_COPIED.has(event.kind) || (event.kind >= 20000 && event.kind < 30000) || deleted.has(event.id)) continue;
    const expires = Number(event.tags.find(([name]) => name === 'expiration')?.[1]);
    if (expires && expires <= now) continue;
    const address = addressOf(event);
    if (address && event.created_at <= (deletedAddresses.get(address) ?? -1)) continue;
    const key = address ?? event.id;
    const other = newest.get(key);
    if (!other || event.created_at > other.created_at || (event.created_at === other.created_at && event.id < other.id)) newest.set(key, event);
  }
  return [...newest.values()].sort((a, b) => a.created_at - b.created_at);
}

export interface CopyProgress { stage: 'reading' | 'sending'; done: number; total: number }
export interface CopyResult { found: number; sent: number; failed: string[] }

/** Puts everything the account published on every one of its relays that lacks it. */
export async function copyToRelays(nostr: Pool, relays: string[], targets: string[], { me, signer, signal, onProgress }: {
  me: string;
  signer: NostrSigner;
  signal: AbortSignal;
  onProgress: (progress: CopyProgress) => void;
}): Promise<CopyResult> {
  const known = new Map<string, NostrEvent>();
  const has = new Map<string, Set<string>>();
  const failed = new Set<string>();
  const learn = (events: NostrEvent[]) => { for (const event of events) if (event.pubkey === me && !known.has(event.id) && verifyEvent(event)) known.set(event.id, event); };
  for (const [index, relay] of relays.entries()) {
    signal.throwIfAborted();
    onProgress({ stage: 'reading', done: index, total: relays.length });
    try {
      const info = known.size ? await fetchRelayInfo(relay, signal).catch(() => undefined) : undefined;
      const difference = info?.nips.includes(77) ? await compare(relay, me, known.values(), signer, signal).catch(() => undefined) : undefined;
      if (difference) {
        const here = new Set([...known.keys()].filter((id) => !difference.lacks.has(id)));
        const ids = [...difference.extra];
        for (let at = 0; at < ids.length; at += 200) {
          learn(await nostr.relay(relay).query([{ ids: ids.slice(at, at + 200) }], { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) }));
        }
        for (const id of ids) here.add(id);
        has.set(relay, here);
      } else {
        const events = await fetchAll(nostr, relay, { authors: [me] }, signal);
        learn(events);
        has.set(relay, new Set(events.map((event) => event.id)));
      }
    } catch (error) {
      if (signal.aborted) throw error;
      failed.add(relay);
    }
  }
  const events = copyable(known.values(), Math.floor(Date.now() / 1000));
  const work = targets.filter((relay) => has.has(relay)).map((relay) => ({ relay, missing: events.filter((event) => !has.get(relay)!.has(event.id)) }));
  const total = work.reduce((sum, { missing }) => sum + missing.length, 0);
  let done = 0;
  let sent = 0;
  onProgress({ stage: 'sending', done, total });
  await Promise.all(work.map(async ({ relay, missing }) => {
    let refusals = 0;
    for (const event of missing) {
      signal.throwIfAborted();
      try {
        await nostr.relay(relay).event(event, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
        sent++;
        refusals = 0;
      } catch {
        signal.throwIfAborted();
        // One it does not want is skipped; one after another means it takes nothing from here now.
        if (++refusals >= 10) {
          failed.add(relay);
          return;
        }
      }
      onProgress({ stage: 'sending', done: ++done, total });
    }
  }));
  return { found: events.length, sent, failed: [...failed] };
}

/** Asks one relay, or every relay, to erase all the account ever put there (NIP-62). It cannot be taken back. */
export async function requestToVanish(nostr: Pool, signer: NostrSigner, relays: string[], everywhere: boolean, reason: string): Promise<string[]> {
  const event = await signer.signEvent({
    kind: 62, content: reason, created_at: Math.floor(Date.now() / 1000),
    tags: everywhere ? [['relay', 'ALL_RELAYS']] : relays.map((relay) => ['relay', relay]),
  });
  const results = await Promise.allSettled(relays.map((relay) => nostr.relay(relay).event(event, { signal: AbortSignal.timeout(10_000) }).then(() => relay)));
  return results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
}

/** One request to a relay from someone who runs it (NIP-86). Throws what the relay answers when it refuses. */
export async function manageRelay(relay: string, signer: NostrSigner, method: string, params: (string | number)[] = []): Promise<unknown> {
  // Signed for the address as relays write their own: no slash after a bare host.
  const url = relay.replace(/^ws/, 'http').replace(/^(https?:\/\/[^/]+)\/$/, '$1');
  const payload = { method, params };
  const authorization = await signedToken(url, 'POST', (template) => signer.signEvent(template), true, payload);
  const response = await fetch(url, {
    method: 'POST', credentials: 'omit', signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/nostr+json+rpc', Authorization: authorization },
    body: JSON.stringify(payload),
  });
  const answer: unknown = await response.json().catch(() => undefined);
  const { result, error } = (answer && typeof answer === 'object' ? answer : {}) as { result?: unknown; error?: unknown };
  if (typeof error === 'string' && error) throw new Error(error.slice(0, 200));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return result;
}

/** Asks a relay to let the account in with an invite code, or to let it go (NIP-43). Only that relay hears it. */
export async function askMembership(nostr: Pool, relay: string, signer: NostrSigner, code?: string): Promise<void> {
  const event = await signer.signEvent({
    kind: code ? 28934 : 28936, content: '', created_at: Math.floor(Date.now() / 1000), tags: [['-'], ...(code ? [['claim', code]] : [])],
  });
  await nostr.relay(relay).event(event, { signal: AbortSignal.timeout(10_000) });
}
