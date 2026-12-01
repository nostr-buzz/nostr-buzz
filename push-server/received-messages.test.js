import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { openReceivedMessages } from './received-messages.js';

it('retries an unpublished zap promptly and remembers individual relay acknowledgments after a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'buzz-outbox-'));
  const path = join(dir, 'received.sqlite');
  const key = Buffer.alloc(32, 1);
  const store = openReceivedMessages(path, key);
  const db = new DatabaseSync(path, { readOnly: true });
  let now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const receipt = { id: 'receipt', created_at: Math.floor(now / 1000) };
  const relays = ['wss://first.example/', 'wss://second.example/'];
  const next = () => db.prepare('SELECT due FROM zap_outbox').get()?.due;
  try {
    store.add('owner', 'spark', { id: 'id', paymentHash: 'ab'.repeat(32), invoice: 'invoice' }, '', '{}');
    now += 3000;
    await store.poll(async () => ({ settled: true }), () => ({ receipt, relays }));
    const offline = vi.fn();
    for (let attempt = 0; attempt < 4; attempt++) {
      await store.deliver(offline, undefined, attempt > 0);
      expect(offline).toHaveBeenCalledTimes(attempt + 1);
      expect(next() - now).toBeGreaterThan(0);
      expect(next() - now).toBeLessThanOrEqual(30_000);
      now = next();
    }
    await store.deliver((event, destinations, deadline, ack) => {
      expect(event).toEqual(receipt);
      expect(destinations).toEqual(relays);
      expect(deadline).toBeGreaterThan(now);
      ack('wss://unknown.example/');
      ack(relays[0]);
      ack(relays[0]);
    }, undefined, true);
    now = next();
    const restarted = openReceivedMessages(path, key);
    await restarted.deliver((event, destinations) => {
      expect(event).toEqual(receipt);
      expect(destinations).toEqual([relays[1]]);
    }, undefined, true);
    expect(next() - now).toBeGreaterThan(30_000);
    now = next();
    await restarted.deliver((_event, destinations, _deadline, ack) => destinations.forEach(ack), undefined, true);
    expect(next()).toBeUndefined();
  } finally {
    clock.mockRestore();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
