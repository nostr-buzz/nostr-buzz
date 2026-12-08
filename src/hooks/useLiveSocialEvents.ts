import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { matchFilters } from 'nostr-tools/filter';
import { useMemo, useState, useSyncExternalStore } from 'react';

import { localDeletions, subscribeLocalDeletions } from '@/lib/social/localDeletions';

type Pool = ReturnType<typeof useNostr>['nostr'];
export interface Snapshot { events: NostrEvent[]; isLoading: boolean }
const pending: Snapshot = { events: [], isLoading: true };
const empty: Snapshot = { events: [], isLoading: false };
const byTime = (a: NostrEvent, b: NostrEvent) => b.created_at - a.created_at || a.id.localeCompare(b.id);

interface Channel {
  receive(event: NostrEvent, immediate?: boolean): void;
  release(): void;
  listeners: Set<() => void>;
  snapshot: Snapshot;
  /** Set while no one watches: the subscription closes when it fires. */
  closing?: ReturnType<typeof setTimeout>;
}

/**
 * How long a subscription no one watches stays open. Switching away and back (another tab or
 * section, a post and Back) finds it still running instead of asking every relay again.
 */
const LINGER = 30_000;

// A page and its sidebar can observe the same stream. Retain recent events across changes
// to a visible block of posts so a reply arriving during a new history fetch is not lost.
class RelayActivity {
  private recent = new Map<string, NostrEvent>();
  private channels = new Map<string, Channel>();
  constructor(private pool: Pool, private relays: string[]) {}

  publish(event: NostrEvent, immediate = false) {
    if (event.created_at > Math.floor(Date.now() / 1000) + 60 || (!immediate && this.recent.has(event.id))) return;
    this.recent.set(event.id, event);
    if (this.recent.size > 6000) this.recent.delete(this.recent.keys().next().value!);
    for (const channel of this.channels.values()) channel.receive(event, immediate);
  }

  observe(key: string, filters: NostrFilter[], limit: number) {
    // Until the subscription starts (after paint), show what is already known, so a remounted
    // feed (Back) or a grown block keeps its counts instead of flashing empty.
    let preview: Snapshot | undefined;
    const getSnapshot = () => this.channels.get(key)?.snapshot ?? (preview ??= this.preview(filters, limit));
    const subscribe = (listener: () => void) => {
      if (!filters.length) return () => {};
      const channel = this.channels.get(key) ?? this.start(key, filters, limit);
      clearTimeout(channel.closing);
      channel.closing = undefined;
      channel.listeners.add(listener);
      return () => {
        channel.listeners.delete(listener);
        if (channel.listeners.size) return;
        channel.closing = setTimeout(() => {
          if (channel.listeners.size) return;
          channel.release();
          if (this.channels.get(key) === channel) this.channels.delete(key);
        }, LINGER);
      };
    };
    return { subscribe, getSnapshot };
  }

  private preview(filters: NostrFilter[], limit: number): Snapshot {
    if (!filters.length) return empty;
    const events = [...this.recent.values()].filter(event => matchFilters(filters, event)).sort(byTime).slice(0, limit);
    return events.length ? { events, isLoading: true } : pending;
  }

  private start(key: string, filters: NostrFilter[], limit: number): Channel {
    const controller = new AbortController();
    const { signal } = controller;
    const retryTimers = new Set<ReturnType<typeof setTimeout>>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rows = new Map<string, NostrEvent>();
    const flush = () => {
      timer = undefined;
      if (signal.aborted) return;
      const events = [...rows.values()].sort(byTime).slice(0, limit);
      rows = new Map(events.map(e => [e.id, e]));
      channel.snapshot = { events, isLoading: false };
      for (const notify of channel.listeners) notify();
    };
    const schedule = () => { timer ??= setTimeout(flush, 80); };
    const timeout = setTimeout(schedule, 8000);
    const channel: Channel = {
      snapshot: pending, listeners: new Set(),
      receive(event, immediate) {
        if (!matchFilters(filters, event)) return;
        if (!rows.has(event.id)) {
          rows.set(event.id, event);
          schedule();
        }
        if (immediate && timer !== undefined) {
          clearTimeout(timer);
          flush();
        }
      },
      release() {
        controller.abort();
        clearTimeout(timeout);
        clearTimeout(timer);
        for (const retry of retryTimers) clearTimeout(retry);
      },
    };
    this.channels.set(key, channel);
    for (const event of this.recent.values()) channel.receive(event);
    if (rows.size) { clearTimeout(timer); flush(); }
    // An empty answer from the fastest relay is not the result: rows end loading at once,
    // "nothing found" waits for every relay to answer or fail (or for the timeout above).
    const answered = new Set<string>();
    const settle = (url: string) => {
      answered.add(url);
      if (channel.snapshot.isLoading && this.relays.every(relay => answered.has(relay))) schedule();
    };
    // A slow or refused relay must not end the other subscriptions at EOSE.
    const listen = async (url: string) => {
      try {
        for await (const msg of this.pool.relay(url).req(filters, { signal })) {
          if (signal.aborted) return;
          if (msg[0] === 'EVENT') this.publish(msg[2]);
          if (msg[0] === 'EOSE') settle(url);
        }
      } catch { /* NRelay1 reconnects its socket. Reissue explicitly closed subscriptions too. */ }
      if (!signal.aborted) {
        settle(url);
        const retry = setTimeout(() => { retryTimers.delete(retry); void listen(url); }, 5000);
        retryTimers.add(retry);
      }
    };
    for (const url of this.relays) void listen(url);
    return channel;
  }
}

// Mounted observers retain their source. Visiting many notes with different relay hints
// should not retain a history buffer for each group after leaving those notes.
const pools = new WeakMap<Pool, Map<string, WeakRef<RelayActivity>>>();

function activity(pool: Pool, relayKey: string): RelayActivity {
  let sources = pools.get(pool);
  if (!sources) { sources = new Map(); pools.set(pool, sources); }
  let source = sources.get(relayKey)?.deref();
  if (!source) {
    for (const [key, ref] of sources) if (!ref.deref()) sources.delete(key);
    source = new RelayActivity(pool, JSON.parse(relayKey));
    sources.set(relayKey, new WeakRef(source));
  }
  return source;
}

/** A signed event acknowledged by the publisher can render before the first relay echo. */
export function acceptSocialEvent(pool: Pool, event: NostrEvent) {
  for (const source of pools.get(pool)?.values() ?? []) source.deref()?.publish(event, true);
}

export function useLiveSocialEvents(relays: string[], filters: NostrFilter[], limit: number) {
  const { nostr } = useNostr();
  const relayKey = JSON.stringify(relays);
  const filterKey = JSON.stringify(filters);
  const store = useMemo(() => activity(nostr, relayKey).observe(filterKey + ':' + limit, JSON.parse(filterKey), limit),
    [nostr, relayKey, filterKey, limit]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/**
 * Keeps the last full answer while a list is paused (scrolled far away) or while a wider
 * request (more posts in the block) is still loading, so counts and reactions don't blink.
 */
export function useSteadySnapshot(snapshot: Snapshot, active: boolean): Snapshot {
  const [held, setHeld] = useState(snapshot);
  const fresh = active && !(snapshot.isLoading && snapshot.events.length < held.events.length);
  if (fresh && held !== snapshot) setHeld(snapshot);
  return fresh ? snapshot : held;
}

/** Only a deletion signed by the event's own author can hide it. */
export function useUndeleted(events: NostrEvent[], relays: string[], enabled = true): NostrEvent[] {
  const local = useSyncExternalStore(subscribeLocalDeletions, localDeletions, localDeletions);
  const sorted = useMemo(() => [...events].sort((a, b) => a.id.localeCompare(b.id)), [events]);
  const filters: NostrFilter[] = [];
  if (enabled) for (let i = 0; i < sorted.length; i += 200) {
    const batch = sorted.slice(i, i + 200);
    filters.push({ kinds: [5], authors: [...new Set(batch.map(e => e.pubkey))].sort(), '#e': batch.map(e => e.id), limit: 200 });
  }
  const { events: deletions } = useLiveSocialEvents(relays, filters, Math.max(200, sorted.length));
  return useMemo(() => {
    if (!deletions.length && !local.size) return events;
    const removed = new Set<string>();
    for (const event of deletions) for (const [tag, id] of event.tags) if (tag === 'e') removed.add(event.pubkey + ':' + id);
    return events.filter(event => {
      const key = event.pubkey + ':' + event.id;
      return !local.has(key) && !removed.has(key);
    });
  }, [deletions, events, local]);
}
