import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openReceivedMessages } from '../received-messages.js';

test('retries an unpublished zap promptly and remembers individual relay acknowledgments after a restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'buzz-outbox-'));
  const path = join(dir, 'received.sqlite');
  const key = Buffer.alloc(32, 1);
  const store = openReceivedMessages(path, key);
  const db = new DatabaseSync(path, { readOnly: true });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const receipt = { id: 'receipt', created_at: Math.floor(now / 1000) };
  const relays = ['wss://first.example/', 'wss://second.example/'];
  const next = () => db.prepare('SELECT due FROM zap_outbox').get()?.due;
  try {
    store.add('owner', 'spark', { id: 'id', paymentHash: 'ab'.repeat(32), invoice: 'invoice' }, '', '{}');
    now += 3000;
    await store.poll(async () => ({ settled: true }), () => ({ receipt, relays }));
    const offline = t.mock.fn();
    for (let attempt = 0; attempt < 4; attempt++) {
      await store.deliver(offline, undefined, attempt > 0);
      assert.equal(offline.mock.callCount(), attempt + 1);
      assert.ok(next() > now && next() - now <= 30_000);
      now = next();
    }
    await store.deliver((event, destinations, deadline, ack) => {
      assert.deepEqual(event, receipt);
      assert.deepEqual(destinations, relays);
      assert.ok(deadline > now);
      ack('wss://unknown.example/');
      ack(relays[0]);
      ack(relays[0]);
    }, undefined, true);
    now = next();
    const restarted = openReceivedMessages(path, key);
    await restarted.deliver((event, destinations) => {
      assert.deepEqual(event, receipt);
      assert.deepEqual(destinations, [relays[1]]);
    }, undefined, true);
    assert.ok(next() - now > 30_000);
    now = next();
    await restarted.deliver((_event, destinations, _deadline, ack) => destinations.forEach(ack), undefined, true);
    assert.equal(next(), undefined);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
