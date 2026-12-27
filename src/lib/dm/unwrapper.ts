import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';

import { unwrapGiftWrap } from './nip17';
import type { Rumor } from './types';

export type UnwrapRequest = { type: 'key'; secret: string } | { type: 'open'; id: number; wrap: NostrEvent };
export type UnwrapReply = { id: number; rumor: Rumor } | { id: number; error: string };

export interface Unwrapper {
  open(wrap: NostrEvent): Promise<Rumor>;
  close(): void;
}

interface Waiting {
  wrap: NostrEvent;
  resolve(rumor: Rumor): void;
  reject(error: Error): void;
}

/**
 * Opens gift wraps for one account. When this app holds the key (`secret`), a worker does the
 * decryption. Extensions and remote signers, browsers without workers and a worker that
 * fails all use the signer on the page, as before.
 */
export function createUnwrapper(signer: NostrSigner, secret: string | undefined): Unwrapper {
  const onPage: Unwrapper = { open: wrap => unwrapGiftWrap(signer, wrap), close: () => {} };
  if (!secret || typeof Worker === 'undefined') return onPage;

  const waiting = new Map<number, Waiting>();
  let worker: Worker | undefined;
  let closed = false;
  let lastId = 0;
  const giveUp = () => {
    worker?.terminate();
    worker = undefined;
    for (const { wrap, resolve, reject } of waiting.values()) onPage.open(wrap).then(resolve, reject);
    waiting.clear();
  };
  try {
    worker = new Worker(new URL('./unwrap.worker.ts', import.meta.url), { type: 'module', name: 'messages' });
    worker.onerror = giveUp;
    worker.onmessageerror = giveUp;
    worker.onmessage = ({ data }: MessageEvent<UnwrapReply>) => {
      const request = waiting.get(data.id);
      if (!request) return;
      waiting.delete(data.id);
      if ('rumor' in data) request.resolve(data.rumor);
      else request.reject(new Error(data.error));
    };
    worker.postMessage({ type: 'key', secret } satisfies UnwrapRequest);
  } catch {
    worker = undefined;
  }

  return {
    open: wrap => {
      if (closed) return Promise.reject(new Error('Closed'));
      const running = worker;
      if (!running) return onPage.open(wrap);
      return new Promise((resolve, reject) => {
        const id = ++lastId;
        waiting.set(id, { wrap, resolve, reject });
        const { id: eventId, pubkey, created_at, kind, tags, content, sig } = wrap;
        running.postMessage({ type: 'open', id, wrap: { id: eventId, pubkey, created_at, kind, tags, content, sig } } satisfies UnwrapRequest);
      });
    },
    close: () => {
      closed = true;
      worker?.terminate();
      worker = undefined;
      for (const { reject } of waiting.values()) reject(new Error('Closed'));
      waiting.clear();
    },
  };
}
