import { NPool, NRelay1, type NRelay1Opts, type NostrEvent, type NostrFilter } from '@nostrify/nostrify';

import { keepVersion } from '@/lib/versions';

const published = new Set<(event: NostrEvent) => void>();
/** Calls back with each event this app has sent to the account's relays. */
export function onPublished(tell: (event: NostrEvent) => void): () => void {
  published.add(tell);
  return () => void published.delete(tell);
}

/** Use the browser's endpoint identity, including the full path and query string. */
export class RelayPool extends NPool {
  override relay(url: string) {
    return super.relay(new URL(url).href);
  }

  override event(event: NostrEvent, opts?: Parameters<NPool['event']>[1]) {
    // So the profile and lists can go back to how they were (Settings, Earlier versions).
    void keepVersion(event);
    return super.event(event, opts).then(() => { for (const tell of published) tell(event); });
  }
}

class RelayBackoff {
  retries = 0;
  current = 0;
  until = 0;

  next() {
    this.current = this.retries === 0 ? 5000 : Math.min(this.current * 2, 120_000);
    this.retries++;
    this.until = performance.now() + this.current;
    return this.current;
  }

  reset() {
    this.retries = 0;
    this.current = 0;
    this.until = 0;
  }
}

function waitForRetry(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** Relays allow 20 open requests on a connection; what asks for more is refused. Two are left spare. */
const MAX_OPEN = 18;
const FEWEST_OPEN = 4;
const ASK_AGAIN = 4;

export class PooledRelay extends NRelay1 {
  private readonly retry: RelayBackoff;
  private readonly stopped = new AbortController();
  private limit = MAX_OPEN;
  private open = 0;
  /** A second connection for the busy moments, opened when the first is full. */
  private second?: PooledRelay;
  private readonly waiting: (() => void)[] = [];
  private lastAsked = '';
  private readonly refused = new Set<string>();

  constructor(private readonly address: string, private readonly options: NRelay1Opts) {
    const [url, opts] = [address, options];
    const retry = new RelayBackoff();
    super(url, {
      ...opts,
      backoff: retry,
      log: entry => {
        if (entry.ns === 'relay.ws.state') {
          if (entry.state === 'open') retry.reset();
          // With live subscriptions the SDK calls retry.next() itself. Without
          // any, it closes the socket and the next operation would wake it immediately.
          if (entry.state === 'close' && !this.socket.closedByUser && !this.subscriptions.length) retry.next();
        }
        opts.log?.(entry);
      },
    });
    this.retry = retry;
  }

  override async *req(filters: NostrFilter[], opts: { signal?: AbortSignal } = {}) {
    const signal = opts.signal ? AbortSignal.any([opts.signal, this.stopped.signal]) : this.stopped.signal;
    const lane = await this.takeLane(signal);
    try {
      yield* lane.ask(filters, signal);
    } finally {
      lane.open--;
      this.waiting.shift()?.();
    }
  }

  /** A connection with room for one more request; waits for a turn when both are full. */
  private async takeLane(signal: AbortSignal): Promise<PooledRelay> {
    for (let first = true; ; first = false) {
      signal.throwIfAborted();
      let lane: PooledRelay | undefined = this.open < this.limit ? this : undefined;
      if (!lane) {
        this.second ??= new PooledRelay(this.address, this.options);
        if (this.second.open < this.second.limit) lane = this.second;
      }
      if (lane) {
        lane.open++;
        return lane;
      }
      await new Promise<void>((resolve, reject) => {
        const turn = () => {
          signal.removeEventListener('abort', abort);
          resolve();
        };
        const abort = () => {
          this.waiting.splice(this.waiting.indexOf(turn), 1);
          reject(signal.reason);
        };
        signal.addEventListener('abort', abort, { once: true });
        // One that waited and found its place taken stays at the front.
        if (first) this.waiting.push(turn);
        else this.waiting.unshift(turn);
      });
    }
  }

  private async *ask(filters: NostrFilter[], signal: AbortSignal) {
    for (let attempt = 0; ; attempt++) {
      const delay = this.retry.until - performance.now();
      if (delay > 0 && this.socket.closedByUser) await waitForRetry(delay, signal);
      signal.throwIfAborted();
      const messages = super.req(filters, { signal });
      // The request goes out within this first call, so its id is known right after it.
      let next = messages.next();
      const id = this.lastAsked;
      let answered = false;
      try {
        for (let result = await next; !result.done; result = await next) {
          answered = true;
          yield result.value;
          next = messages.next();
        }
      } finally {
        await messages.return(undefined);
      }
      // Without this a refusal for being busy reads as "nothing found".
      if (!this.refused.delete(id) || answered) return;
      this.limit = Math.max(FEWEST_OPEN, Math.min(this.limit, this.open - 1));
      if (attempt === ASK_AGAIN) throw new Error('Relay is busy');
      await waitForRetry(250 * 2 ** attempt, signal);
    }
  }

  protected override send(msg: Parameters<NRelay1['send']>[0]) {
    if (msg[0] === 'REQ') this.lastAsked = msg[1];
    return super.send(msg);
  }

  protected override receive(msg: Parameters<NRelay1['receive']>[0]) {
    if (msg[0] === 'CLOSED' && /too many|rate.?limit|slow down/i.test(msg[2])) this.refused.add(msg[1]);
    super.receive(msg);
  }

  override async event(event: NostrEvent, opts: { signal?: AbortSignal } = {}) {
    this.stopped.signal.throwIfAborted();
    const signal = opts.signal ?? AbortSignal.timeout(15_000);
    signal.throwIfAborted();
    if (this.retry.until > performance.now() && this.socket.readyState === WebSocket.CLOSED) {
      throw new Error('Relay unavailable during reconnect backoff');
    }
    await super.event(event, { signal });
  }

  override close() {
    this.stopped.abort();
    void this.second?.close();
    return super.close();
  }
}
