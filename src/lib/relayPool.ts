import { NPool, NRelay1, type NRelay1Opts, type NostrEvent, type NostrFilter } from '@nostrify/nostrify';

/** Use the browser's endpoint identity, including the full path and query string. */
export class RelayPool extends NPool {
  override relay(url: string) {
    return super.relay(new URL(url).href);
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

export class PooledRelay extends NRelay1 {
  private readonly retry: RelayBackoff;
  private readonly stopped = new AbortController();

  constructor(url: string, opts: NRelay1Opts) {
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
    const delay = this.retry.until - performance.now();
    if (delay > 0 && this.socket.closedByUser) await waitForRetry(delay, signal);
    signal.throwIfAborted();
    yield* super.req(filters, { signal });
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
    return super.close();
  }
}
