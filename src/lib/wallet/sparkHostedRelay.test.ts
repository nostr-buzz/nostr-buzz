// @vitest-environment node
// Node's own WebSocket and events: the relay client mixes badly with the simulated page's.
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { NRelay1, NSecSigner } from '@nostrify/nostrify';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { afterEach, expect, it, vi } from 'vitest';

import { closeRelay, serveHostedConnection } from './sparkHostedRelay';
import type { WalletBackend } from './types';

const servers: Server[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

/** A relay just able to accept events and end subscriptions, which can stop answering a connection. */
function tinyRelay(answers: (connection: number) => boolean) {
  let connections = 0;
  const server = createServer();
  servers.push(server);
  server.on('upgrade', (request, socket: Duplex) => {
    const connection = ++connections;
    const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const send = (message: unknown) => {
      const data = Buffer.from(JSON.stringify(message));
      const head = data.length < 126 ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]);
      socket.write(Buffer.concat([head, data]));
    };
    let buffered = Buffer.alloc(0);
    socket.on('error', () => {});
    socket.on('data', (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      // Client frames are masked text frames, short enough for a 7 or 16 bit length.
      while (buffered.length >= 2) {
        const short = buffered[1] & 127;
        const start = short === 126 ? 4 : 2;
        if (buffered.length < start) return;
        const length = short === 126 ? buffered.readUInt16BE(2) : short;
        if (buffered.length < start + 4 + length) return;
        const mask = buffered.subarray(start, start + 4);
        const text = Buffer.from(buffered.subarray(start + 4, start + 4 + length).map((byte, index) => byte ^ mask[index % 4]));
        const opcode = buffered[0] & 15;
        buffered = buffered.subarray(start + 4 + length);
        if (opcode === 8) { socket.end(Buffer.from([0x88, 0])); return; }
        if (opcode !== 1 || !answers(connection)) continue;
        const message = JSON.parse(text.toString('utf8')) as [string, string | { id: string }];
        if (message[0] === 'EVENT' && typeof message[1] === 'object') send(['OK', message[1].id, true, '']);
        if (message[0] === 'REQ') send(['EOSE', message[1]]);
      }
    });
  });
  return new Promise<string>(resolve => {
    server.listen(0, '127.0.0.1', () => resolve(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/`));
  });
}

it('stops waiting for a relay whose close never arrives', async () => {
  vi.useFakeTimers();
  // Node leaves a socket closed while still connecting without a close event to wait for.
  let returned = false;
  const closing = closeRelay({ close: () => new Promise<void>(() => {}) }).then(() => { returned = true; });
  await vi.advanceTimersByTimeAsync(1900);
  expect(returned).toBe(false);
  await vi.advanceTimersByTimeAsync(200);
  await closing;
  expect(returned).toBe(true);
});

it('closes a relay that is still connecting', async () => {
  // Accepts the connection and never answers the handshake, as a slow relay does.
  const server = createServer();
  servers.push(server);
  server.on('upgrade', (_request, socket: Duplex) => { socket.on('error', () => {}); });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  const relay = new NRelay1(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/`, { backoff: false, idleTimeout: false });
  await new Promise(resolve => setTimeout(resolve, 200));
  const started = Date.now();
  await closeRelay(relay);
  expect(Date.now() - started).toBeLessThan(3000);
}, 8000);

it('reconnects when the relay goes silent with the socket open', async () => {
  let silent = false;
  const url = await tinyRelay(connection => !(silent && connection === 1));
  const key = generateSecretKey();
  const stop = new AbortController();
  const events: string[] = [];
  const recovered = Promise.withResolvers<void>();
  const wallet = { kind: 'spark', label: 'test', close: async () => {} } as unknown as WalletBackend;
  const serving = serveHostedConnection({
    wallet, signer: new NSecSigner(key), signal: stop.signal, relayUrl: url,
    grant: { id: getPublicKey(key), client: getPublicKey(generateSecretKey()), name: 'test', paymentMode: 'blocked', allowHistory: false },
    store: { reserve: () => 'reserved', complete: () => {} },
    alive: { every: 100, timeout: 200 },
    onReady: () => {
      events.push('ready');
      if (events.length === 1) silent = true;
      else recovered.resolve();
    },
    onOffline: () => events.push('offline'),
  });
  await recovered.promise;
  expect(events).toEqual(['ready', 'offline', 'ready']);
  stop.abort();
  await serving;
}, 15_000);
