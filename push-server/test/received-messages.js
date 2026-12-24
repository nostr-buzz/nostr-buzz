import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { bech32 } from '@scure/base';
import { InvoiceStatus } from '@buildonspark/spark-sdk/proto/spark';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { readSparkSettlement } from '../spark-invoices.js';
import { openDmReads } from '../dm-reads.js';
import { openReceivedMessages } from '../received-messages.js';
import { noteText, openSocialPush } from '../social-push.js';
import { SUPPORTER_OWNER } from '../supporters.js';

test('closed-wallet settlement updates public supporter totals once and reorders an open board', async t => {
  const path = join(mkdtempSync(join(tmpdir(), 'buzz-board-')), 'received.sqlite');
  const issuer = generateSecretKey();
  const store = openReceivedMessages(path, issuer);
  const alice = generateSecretKey(), bob = generateSecretKey();
  const owner = SUPPORTER_OWNER;
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const reports = [];
  const unsubscribe = store.supporters.subscribe(rows => reports.push(rows.map(({ pubkey, sats }) => [pubkey, sats])));
  function add(actor, sats, message = '', anonTag) {
    const tags = [['p', owner], ['amount', String(sats * 1000)]];
    if (anonTag) tags.push(anonTag);
    const request = finalizeEvent({ kind: 9734, tags, created_at: Math.floor(now / 1000), content: message }, actor);
    const raw = JSON.stringify(request);
    const hash = createHash('sha256').update(request.id).digest();
    const words = Array(7).fill(0);
    for (const [tag, bytes] of [[1, hash], [23, createHash('sha256').update(raw).digest()]]) {
      const field = bech32.toWords(bytes);
      words.push(tag, field.length >> 5, field.length % 32, ...field);
    }
    const invoice = bech32.encode('lnbc' + (sats * 10) + 'n', [...words, ...Array(104).fill(0)], false);
    store.add(owner, 'spark', { id: request.id, paymentHash: hash.toString('hex'), sparkInvoice: request.id, invoice }, '', raw);
  }
  let lastReceipt;
  async function settle() {
    now += 3500;
    await store.poll(async job => ({ settled: true, transferId: job.id }), (_, job) => {
      lastReceipt = finalizeEvent({ kind: 9735, tags: [['p', owner], ['bolt11', job.invoice], ['description', job.zapText]],
        content: '', created_at: Math.floor(now / 1000) }, issuer);
      return { receipt: lastReceipt, relays: [] };
    });
  }
  try {
    add(bob, 210, 'Thank you!');
    await settle();
    add(alice, 200, 'First donation');
    await settle();
    const firstAliceReceipt = lastReceipt;
    assert.deepEqual(reports.at(-1), [[getPublicKey(bob), 210], [getPublicKey(alice), 200]]);
    store.supporters.record(lastReceipt);
    add(alice, 21, 'Latest public message');
    await settle();
    const expected = [[getPublicKey(alice), 221], [getPublicKey(bob), 210]];
    assert.deepEqual(reports.at(-1), expected);
    assert.equal(store.supporters.top()[0].message, 'Latest public message');
    // Reimport from different relays, including an older receipt, after migrating a legacy row.
    const writer = new DatabaseSync(path);
    try { writer.prepare('UPDATE supporter_credits SET message=NULL,message_at=NULL WHERE pubkey=?').run(getPublicKey(alice)); }
    finally { writer.close(); }
    store.supporters.record(lastReceipt);
    store.supporters.record(firstAliceReceipt);
    store.supporters.record(lastReceipt);
    assert.equal(store.supporters.top()[0].message, 'Latest public message');
    add(alice, 2, '   ');
    await settle();
    assert.equal(store.supporters.top()[0].message, 'Latest public message');
    add(bob, 999, 'Public from anonymous', ['anon']);
    await settle();
    add(alice, 2, 'Private zap', ['anon', 'opaque encrypted sender data']);
    await settle();
    const rows = store.supporters.top();
    assert.deepEqual(rows.map(({ pubkey, sats }) => [pubkey, sats]), [
      [null, 999], [getPublicKey(alice), 223], [getPublicKey(bob), 210], [null, 2]]);
    assert.match(rows[0].id, /^[a-f0-9]{64}$/);
    assert.notEqual(rows[0].id, rows[3].id);
    assert.deepEqual(rows.map(row => row.message), ['Public from anonymous', 'Latest public message', 'Thank you!', undefined]);
    const reopened = openReceivedMessages(path, issuer);
    assert.deepEqual(reopened.supporters.top(), rows);
    assert.deepEqual(reopened.supporters.top({ namedOnly: true }).map(row => ({...row})), [
      { pubkey: getPublicKey(alice), sats: 223 }, { pubkey: getPublicKey(bob), sats: 210 }]);

    // From 200 sats on, a supporter gets one badge award, signed by the receipt key.
    const carol = generateSecretKey();
    assert.deepEqual(store.badges.lookup(getPublicKey(carol)), { sats: 0 });
    add(carol, 150);
    await settle();
    assert.deepEqual(store.badges.lookup(getPublicKey(carol)), { sats: 150 });
    add(carol, 50);
    await settle();
    const first = store.badges.lookup(getPublicKey(carol));
    assert.equal(first.fresh, true);
    assert.equal(first.sats, 200);
    assert.equal(first.award.kind, 8);
    assert.equal(first.award.pubkey, getPublicKey(issuer));
    assert.ok(verifyEvent(first.award));
    assert.deepEqual(first.award.tags, [['a', `30009:${getPublicKey(issuer)}:nostr-buzz-supporter`], ['p', getPublicKey(carol)]]);
    const again = reopened.badges.lookup(getPublicKey(carol));
    assert.equal(again.award.id, first.award.id);
    assert.equal(again.fresh, undefined);
    // Anonymous zaps prove nothing about who sent them.
    assert.equal(store.badges.lookup(getPublicKey(bob)).sats, 210);
    assert.deepEqual(store.badges.lookup('not a key'), { sats: 0 });
    // Everyone who reached 200 sats is awarded without asking: once each, and kept.
    const due = store.badges.due();
    // Bob's was made by the lookup above, so only Alice is still owed one.
    assert.deepEqual(due.map(award => award.tags[1][1]), [getPublicKey(alice)]);
    assert.ok(due.every(award => award.kind === 8 && verifyEvent(award)));
    assert.deepEqual(store.badges.due(), []);
    assert.deepEqual(store.badges.awards().map(award => award.id).sort(), [first.award.id, store.badges.lookup(getPublicKey(bob)).award.id, ...due.map(award => award.id)].sort());
    const definition = store.badges.definition();
    assert.ok(verifyEvent(definition));
    assert.equal(definition.id, store.badges.definition().id);
    const profile = store.badges.profile();
    assert.ok(verifyEvent(profile));
    assert.equal(profile.pubkey, store.badges.issuer);
    assert.equal(JSON.parse(profile.content).name, 'nostr.buzz');
  } finally {
    unsubscribe();
    rmSync(join(path, '..'), { recursive: true, force: true });
  }
});

test('ordinary Lightning credits a settled invoice once and publishes only its designated support comment', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'buzz-ln-support-'));
  const file = join(dir, 'received.sqlite');
  const issuer = generateSecretKey();
  const store = openReceivedMessages(file, issuer);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const updates = [];
  store.supporters.subscribe(rows => updates.push(rows));
  function add(id, owner, sats, note, publicComment) {
    const paymentHash = createHash('sha256').update(id).digest('hex');
    const support = sats === undefined ? undefined : { sats, message: publicComment };
    store.add(owner, 'spark', { id, paymentHash }, note, undefined, support);
    return paymentHash;
  }
  try {
    const hash = add('public', SUPPORTER_OWNER, 73, 'public support', 'public support');
    add('recipient-only', SUPPORTER_OWNER, 15, 'only for the recipient', '');
    add('no-message', SUPPORTER_OWNER, 19, '', '');
    add('other-address', '12'.repeat(32), 1000, 'another wallet', 'another wallet');
    add('historical', SUPPORTER_OWNER, undefined, 'old private history', undefined);
    now += 4000;
    await store.poll(async () => ({ unpaid: true }), assert.fail);
    assert.deepEqual(store.supporters.top(), []);
    now += 11_000;
    await store.poll(async job => ({ settled: true, transferId: job.id }), assert.fail);
    const rows = store.supporters.top();
    assert.deepEqual(rows.map(({ pubkey, sats, message }) => [pubkey, sats, message]), [
      [null, 73, 'public support'], [null, 19, undefined], [null, 15, undefined]]);
    assert.deepEqual(updates.at(-1), rows);
    assert.ok(rows.every(row => /^[a-f0-9]{64}$/.test(row.id) && row.id !== hash));
    assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
    const restarted = openReceivedMessages(file, issuer);
    restarted.supporters.recordAnonymous({ hash, sats: 73, message: 'rewrite', createdAt: Math.floor(now / 1000) });
    assert.deepEqual(restarted.supporters.top(), rows);
    assert.deepEqual(restarted.supporters.top({ namedOnly: true }), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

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

test('batch badge checks return only the authenticated account’s unexpired acknowledgments across devices', t => {
  const dir = mkdtempSync(join(tmpdir(), 'buzz-badge-checks-'));
  const file = join(dir, 'received.sqlite');
  const owner = 'a'.repeat(64), other = 'b'.repeat(64);
  const first = '1'.repeat(64), second = '2'.repeat(64), otherOnly = '3'.repeat(64), fresh = '4'.repeat(64);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let reads = openDmReads(file, 'fixture-key');
  const sync = (token, fields) => {
    const account = reads.authenticate('Bearer ' + token);
    assert.ok(account);
    return reads.sync(account, { rooms: [], events: [], ...fields });
  };
  try {
    const phone = reads.session(owner).token;
    const unrelated = reads.session(other).token;
    sync(phone, { events: [first, second] });
    sync(unrelated, { events: [otherOnly] });
    now++;
    const tablet = reads.session(owner).token;
    reads.close();
    reads = openDmReads(file, 'fixture-key');
    const checks = [second, otherOnly, first, second, fresh];
    const result = sync(tablet, { checks, check: otherOnly });
    assert.deepEqual(result.seen, [second, first]);
    assert.equal(result.read, false);
    assert.deepEqual(sync(unrelated, { checks, owner }).seen, [otherOnly]);
    assert.deepEqual(sync(tablet, { checks: [] }).seen, []);
    const legacy = sync(tablet, { check: first });
    assert.equal(legacy.read, true);
    assert.equal(Object.hasOwn(legacy, 'seen'), false);

    const batch = Array.from({ length: 128 }, (_, i) => i.toString(16).padStart(64, '0'));
    assert.deepEqual(sync(phone, { checks: batch }).seen, []);
    for (const invalid of [Array(129).fill(first), null, first, [1], ['A'.repeat(64)], ['abc']]) {
      assert.equal(sync(phone, { events: [fresh], checks: invalid }), undefined);
    }
    assert.deepEqual(sync(tablet, { checks: [fresh, otherOnly] }).seen, []);
    assert.deepEqual(sync(phone, { events: [fresh], checks: [fresh] }).seen, [fresh]);
    now += 3 * 86_400_000;
    assert.deepEqual(sync(tablet, { checks }).seen, []);
  } finally {
    reads.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('public reaction handoff checks the exact account acknowledgment before and after the viewing delay', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'buzz-reaction-reads-'));
  const file = join(dir, 'received.sqlite');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: Date.now() });
  const at = Math.floor(Date.now() / 1000);
  const author = generateSecretKey(), actor = generateSecretKey();
  const owner = getPublicKey(author), other = getPublicKey(actor);
  const relay = 'wss://fixture.example/';
  const subs = new Map(['phone', 'tablet'].map(token => [token, {
    token, owner, endpoint: token, socialRelays: [relay], socialSince: { [relay]: at },
  }]));
  const sign = (key, kind, content, tags) => finalizeEvent({ kind, created_at: at, content, tags }, key);
  const post = sign(author, 1, 'post', []);
  const reaction = content => sign(actor, 7, content, [['e', post.id], ['p', owner]]);
  const seen = reaction('+'), viewing = reaction('👍'), unread = reaction('🔥');
  let reads = openDmReads(file, 'fixture-key');
  const acknowledge = (account, ...events) => {
    const bearer = reads.session(account).token;
    reads.sync(reads.authenticate('Bearer ' + bearer), { rooms: [], events });
  };
  const sent = [];
  const social = openSocialPush(file, subs, (sub, payload) => {
    sent.push([sub.token, JSON.parse(payload).id]);
    return true;
  }, assert.fail, (account, id) => reads.hasRead(account, id));
  social.setDevices(new Map([[owner, new Set(subs.keys())]]));
  const channel = social.channel(relay);
  const requests = [];
  channel.setOwners(new Set([owner]), { readyState: WebSocket.OPEN, send: data => {
    const [type, id, filter] = JSON.parse(data);
    if (type === 'REQ') requests.push({ id, filter });
  } });
  const stream = requests[0].id;
  channel.message(['EOSE', stream]);
  const publish = event => {
    channel.message(['EVENT', stream, event]);
    const lookup = requests.at(-1);
    assert.deepEqual(lookup.filter.ids, [post.id]);
    channel.message(['EVENT', lookup.id, post]);
    channel.message(['EOSE', lookup.id]);
  };
  const tick = async ms => { t.mock.timers.tick(ms); await new Promise(resolve => setImmediate(resolve)); };
  try {
    acknowledge(owner, seen.id, post.id);
    acknowledge(other, unread.id);
    reads.close();
    reads = openDmReads(file, 'fixture-key');
    publish(seen);
    publish(viewing);
    publish(unread);
    await tick(1000);
    assert.deepEqual(sent, []);
    acknowledge(owner, viewing.id);
    publish(unread); // A relay repeat cannot reset the first copy's deadline.
    await tick(500);
    assert.deepEqual(sent, [['phone', unread.id], ['tablet', unread.id]]);
    publish(unread);
    await tick(1500);
    assert.equal(sent.length, 2);
  } finally {
    channel.disconnect();
    reads.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a reply or mention notice carries the start of its public note, never what hides behind a warning', () => {
  const note = (content, tags = []) => ({ content, tags });
  assert.equal(noteText(note('  nice photo!  ')), 'nice photo!');
  assert.equal(noteText(note('spoiler', [['content-warning', 'film']])), undefined);
  assert.equal(noteText(note('   ')), undefined);
  assert.equal([...noteText(note('🐝'.repeat(1000)))].length, 400);
  // Characters that JSON escapes six times over still fit in the push payload, or are left out.
  assert.equal(noteText(note('\u0001'.repeat(400))), undefined);
  assert.equal(noteText(note('\u0001'.repeat(300))), '\u0001'.repeat(300));
});
