/**
 * Web of trust: is someone inside your network? You, the people you follow, and the people
 * they follow are. Everyone else is a stranger, which is where almost all spam comes from.
 *
 * Asked only about the people actually on screen (who replied, who mentioned you), never by
 * downloading every follow list of everyone you follow: one question to a relay asks which of
 * up to `BATCH` strangers appear in your follows' lists (kind 3), and the answers are kept on
 * this device so the same person is not asked about again for a while.
 */
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import type { useNostr } from '@nostrify/react';

type Pool = ReturnType<typeof useNostr>['nostr'];

/** `in`: inside your network. `out`: outside it. `checking`: not known yet. `unknown`: could not be asked. */
export type Verdict = 'in' | 'out' | 'checking' | 'unknown';

/**
 * Relays that answer this question as asked (a `limit` per filter, `authors` with `#p`). Others
 * either ignore the limit and send every list, or refuse large filters. The second is asked
 * only when the first doesn't answer.
 */
const RELAYS = ['wss://relay.primal.net/', 'wss://relay.ditto.pub/'];
/** Strangers asked about in one question. */
const BATCH = 20;
/** Follows named in one filter; more follows means more filters in the same question. */
const AUTHORS_PER_FILTER = 300;
/** A list naming several strangers answers for all of them, so a few rounds settle a batch. */
const ROUNDS = 3;
const TIMEOUT = 6000;
const DAY = 24 * 60 * 60 * 1000;
/** How long an answer is kept: someone inside rarely leaves; someone outside may be followed tomorrow. */
const KEEP_IN = 14 * DAY;
const KEEP_OUT = 2 * DAY;
/** Answers kept on this device, the newest kept first. */
const SAVED_LIMIT = 3000;

interface Answer {
  in: boolean;
  /** When it was asked (ms). */
  at: number;
}

type Saved = [pubkey: string, inside: 0 | 1, at: number][];

const storageKey = (owner: string) => `nostr-buzz:trust:${owner}`;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export class WebOfTrust {
  private answers = new Map<string, Answer>();
  /** Asked this session without an answer (relays away): shown, asked again next session. */
  private unanswered = new Set<string>();
  private asking = new Set<string>();
  private queue = new Set<string>();
  private follows: ReadonlySet<string> = new Set();
  private listeners = new Set<() => void>();
  private version = 0;
  private flushTimer?: ReturnType<typeof setTimeout>;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private running = false;

  constructor(private pool: Pool, private owner: string) {
    this.load();
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Changes whenever an answer arrives, for `useSyncExternalStore`. */
  readonly getVersion = () => this.version;

  /** The people you follow. Following someone new can bring strangers inside, so they are asked about again. */
  setFollows(follows: readonly string[]) {
    const next = new Set(follows);
    const first = !this.follows.size;
    const grew = [...next].some((pubkey) => !this.follows.has(pubkey));
    this.follows = next;
    // The first list of a session is the one the saved answers were made with.
    if (first || !grew) return;
    for (const [pubkey, answer] of this.answers) if (!answer.in) this.answers.delete(pubkey);
    this.unanswered.clear();
    this.changed();
  }

  verdict(pubkey: string): Verdict {
    if (pubkey === this.owner || this.follows.has(pubkey)) return 'in';
    const answer = this.answers.get(pubkey);
    if (answer && Date.now() - answer.at < (answer.in ? KEEP_IN : KEEP_OUT)) return answer.in ? 'in' : 'out';
    return this.unanswered.has(pubkey) ? 'unknown' : 'checking';
  }

  /** Ask about these people, soon and together with anyone else asked about meanwhile. */
  request(pubkeys: Iterable<string>) {
    let added = false;
    for (const pubkey of pubkeys) {
      if (this.verdict(pubkey) !== 'checking' || this.asking.has(pubkey) || this.queue.has(pubkey)) continue;
      this.queue.add(pubkey);
      added = true;
    }
    if (added && !this.running) this.flushTimer ??= setTimeout(() => void this.flush(), 60);
  }

  private async flush() {
    this.flushTimer = undefined;
    if (this.running || !this.queue.size || !this.follows.size) return;
    this.running = true;
    const batch = [...this.queue].slice(0, BATCH);
    for (const pubkey of batch) {
      this.queue.delete(pubkey);
      this.asking.add(pubkey);
    }
    try {
      const { inside, outside, unanswered } = await this.ask(batch);
      const at = Date.now();
      for (const pubkey of inside) this.answers.set(pubkey, { in: true, at });
      for (const pubkey of outside) this.answers.set(pubkey, { in: false, at });
      for (const pubkey of unanswered) this.unanswered.add(pubkey);
      this.save();
    } finally {
      for (const pubkey of batch) this.asking.delete(pubkey);
      this.running = false;
      this.changed();
      if (this.queue.size) this.flushTimer ??= setTimeout(() => void this.flush(), 0);
    }
  }

  /** Which of `people` appear in a follow list of someone you follow. */
  private async ask(people: string[]): Promise<{ inside: string[]; outside: string[]; unanswered: string[] }> {
    const remaining = new Set(people);
    const inside: string[] = [];
    const authors = [...this.follows];
    for (let round = 0; round < ROUNDS && remaining.size; round++) {
      const named = [...remaining];
      const filters: NostrFilter[] = chunks(authors, AUTHORS_PER_FILTER)
        .map((chunk) => ({ kinds: [3], authors: chunk, '#p': named, limit: named.length }));
      const lists = await this.query(filters);
      // No relay answered: what is left can't be told apart from spam, so it stays shown.
      if (!lists) return { inside, outside: [], unanswered: [...remaining] };
      let found = false;
      for (const list of lists) {
        if (list.kind !== 3 || !this.follows.has(list.pubkey)) continue;
        for (const [name, pubkey] of list.tags) {
          if (name === 'p' && remaining.delete(pubkey)) {
            inside.push(pubkey);
            found = true;
          }
        }
      }
      // A round that found no one more means no list names the rest.
      if (!found) break;
    }
    return { inside, outside: [...remaining], unanswered: [] };
  }

  /** The first relay that answers in time; undefined when none does. Events are verified by the relay client. */
  private async query(filters: NostrFilter[]): Promise<NostrEvent[] | undefined> {
    for (const url of RELAYS) {
      try {
        return await this.pool.relay(url).query(filters, { signal: AbortSignal.timeout(TIMEOUT) });
      } catch {
        // Try the next relay.
      }
    }
    return undefined;
  }

  private changed() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  private load() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey(this.owner)) ?? '[]') as Saved;
      if (!Array.isArray(saved)) return;
      for (const [pubkey, inside, at] of saved) {
        if (typeof pubkey === 'string' && typeof at === 'number') this.answers.set(pubkey, { in: inside === 1, at });
      }
    } catch {
      // Nothing saved, or storage is unavailable.
    }
  }

  /** Written a moment after the last answer, newest kept, so a busy page writes once. */
  private save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const now = Date.now();
      const saved: Saved = [...this.answers]
        .filter(([, answer]) => now - answer.at < (answer.in ? KEEP_IN : KEEP_OUT))
        .sort((a, b) => b[1].at - a[1].at)
        .slice(0, SAVED_LIMIT)
        .map(([pubkey, answer]) => [pubkey, answer.in ? 1 : 0, answer.at]);
      try {
        localStorage.setItem(storageKey(this.owner), JSON.stringify(saved));
      } catch {
        // Storage full or unavailable: the answers still hold for this session.
      }
    }, 2000);
  }
}
