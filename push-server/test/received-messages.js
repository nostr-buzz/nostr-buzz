import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { InvoiceStatus } from '@buildonspark/spark-sdk/proto/spark';
import { readSparkSettlement } from '../spark-invoices.js';
import { openDmReads } from '../dm-reads.js';
import { openReceivedMessages } from '../received-messages.js';

test('a zap paid directly settles only against its own finalized Spark invoice', async () => {
  const job = { id: 'receive-id', hash: 'ab'.repeat(32), spark: 'recipient', fallback: 'per-payment-invoice' };
  const transferType = { $case: 'satsTransfer', satsTransfer: { transferId: Buffer.alloc(16, 1) } };
  const status = { invoice: 'different-invoice', status: InvoiceStatus.FINALIZED, transferType };
  const wallet = {
    getLightningReceiveRequest: async () => ({ id: job.id, invoice: { paymentHash: job.hash }, status: 'INVOICE_CREATED' }),
    querySparkInvoices: async invoices => {
      assert.deepEqual(invoices, [job.fallback]);
      return { invoiceStatuses: [status] };
    },
  };
  assert.equal(await readSparkSettlement(wallet, job), undefined);
  status.invoice = job.fallback;
  status.status = InvoiceStatus.NOT_FOUND;
  assert.deepEqual(await readSparkSettlement(wallet, job), { unpaid: true });
  status.status = InvoiceStatus.FINALIZED;
  assert.deepEqual(await readSparkSettlement(wallet, job), { settled: true, transferId: '01010101-0101-0101-0101-010101010101' });
});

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

test('read on either device suppresses only that account and preserves concurrent reads across restarts', t => {
  const dir = mkdtempSync(join(tmpdir(), 'buzz-dm-reads-'));
  const file = join(dir, 'received.sqlite');
  const owner = 'a'.repeat(64), other = 'b'.repeat(64), room = 'c'.repeat(64);
  const first = '1'.repeat(64), second = '2'.repeat(64), unread = '3'.repeat(64);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const at = Math.floor(now / 1000);
  let db = openDmReads(file, 'fixture-key');
  try {
    const a = db.session(owner);
    assert.equal(db.authenticate('Bearer ' + a.token), owner);
    assert.equal(db.authenticate('Bearer ' + a.token.replace(owner, other)), undefined);
    assert.notEqual(a.roomKey, db.session(other).roomKey);
    const sync = (who, rooms, events = [], check, firstSeen) => db.sync(who, { rooms, events, check, firstSeen });
    sync(owner, [[room, at, [first]]], [first], undefined, at - 100);
    sync(owner, [[room, at, [second]]], [second]);
    const b = sync(owner, [[room, at - 1]], [], unread, at);
    assert.equal(b.marks[room], at);
    assert.deepEqual(b.ties[room], [first, second]);
    assert.equal(b.read, false);
    assert.equal(b.baseline, at - 100);
    assert.equal(sync(other, [[room, 0]], [], first).marks[room], 0);
    assert.equal(db.hasRead(other, first), false);
    assert.equal(sync(owner, [[room, at + 1000]]), undefined);
    db.close();
    db = openDmReads(file, 'fixture-key');
    assert.equal(db.hasRead(owner, first), true);
    assert.equal(sync(owner, [[room, 0]], [], second).read, true);
    // Historical clients stored inclusive markers without IDs.
    assert.equal(sync(owner, [[room, at + 1]]).ties[room], undefined);
    now += 31 * 86_400_000;
    db.prune();
    assert.equal(db.authenticate('Bearer ' + a.token), undefined);
    assert.equal(db.hasRead(owner, first), false);
    assert.equal(sync(owner, [[room, 0]]).marks[room], at + 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
