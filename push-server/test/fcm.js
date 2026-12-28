import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';

import { callData, callReceipts, callReplies, isCallAddress, openFcm } from '../fcm.js';

const token = `abc:${'x'.repeat(140)}`;
const wrap = { kind: 1059, id: 'a'.repeat(64), pubkey: 'b'.repeat(64), content: 'ciphertext', created_at: 100, tags: [['p', 'c'.repeat(64)], ['expiration', '145'], ['ring', 'ab'.repeat(60)]] };

test('Google gets the sealed note and no account', () => {
  assert.deepEqual(callData(wrap, 101_000), { id: wrap.id, at: '100', until: '145', ring: 'ab'.repeat(60), now: '101000' });
  assert.equal(callData({ ...wrap, tags: wrap.tags.slice(0, 2) }), undefined);
  assert.equal(callData({ ...wrap, tags: [['ring', 'x'.repeat(100)]] }), undefined);
  assert.ok(isCallAddress(token));
  assert.ok(!isCallAddress('https://fcm.googleapis.com/x'));
});

test('signs in once, sends, and reports apps that are gone', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const account = { project_id: 'p', client_email: 'server@p', token_uri: 'https://oauth.test/token', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const seen = [];
  const send = openFcm(Buffer.from(JSON.stringify(account)).toString('base64'), async (url, init) => {
    seen.push({ url, init });
    if (url === account.token_uri) return Response.json({ access_token: 'secret', expires_in: 3600 });
    const { message } = JSON.parse(init.body);
    if (message.token === 'offline') throw new Error('offline');
    if (message.token === 'gone') return Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 });
    if (message.token === 'bad') return Response.json({ error: { message: 'The registration token is not a valid FCM registration token' } }, { status: 400 });
    return Response.json({ name: 'x' });
  });
  assert.equal(await send(token, { id: '1' }, 44.7), 200);
  assert.equal(await send('gone', {}, 10), 410);
  assert.equal(await send('bad', {}, 10), 410);
  assert.equal(await send('offline', {}, 10), 0);
  assert.equal(seen.filter(({ url }) => url === account.token_uri).length, 1);
  assert.equal(seen[1].url, 'https://fcm.googleapis.com/v1/projects/p/messages:send');
  assert.equal(seen[1].init.headers.authorization, 'Bearer secret');
  assert.deepEqual(JSON.parse(seen[1].init.body).message, { token, data: { id: '1' }, android: { priority: 'HIGH', ttl: '44s' } });
  const [head, claims, signature] = seen[0].init.body.get('assertion').split('.');
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), createPublicKey(privateKey), Buffer.from(signature, 'base64url')));
  assert.equal(openFcm(undefined), undefined);
});

test('sends a call again until the phone says it has it', () => {
  let timers = [];
  const receipts = callReceipts({ again: [2500, 6000], wait: (run, ms) => { const timer = { run, ms }; timers.push(timer); return timer; }, stop: (timer) => { timers = timers.filter((other) => other !== timer); } });
  const sent = [];
  const pass = (ms) => { for (const timer of timers.filter((other) => other.ms <= ms)) { timers.splice(timers.indexOf(timer), 1); timer.run(); } };
  receipts.expect('phone', 'one', 45, (left) => sent.push(left));
  pass(2500);
  assert.deepEqual(sent, [42.5]);
  assert.equal(receipts.got('other', 'one', 'rang'), false);
  assert.equal(receipts.got('phone', 'one', 'nonsense'), false);
  assert.equal(receipts.got('phone', 'one', 'rang'), true);
  pass(60_000);
  assert.deepEqual(sent, [42.5]);
  receipts.expect('phone', 'two', 45, (left) => sent.push(left));
  receipts.settle('phone');
  pass(60_000);
  receipts.expect('phone', 'three', 45, () => {});
  pass(60_000);
  assert.equal(sent.length, 1);
  assert.deepEqual(receipts.counts(), { sent: 3, again: 3, rang: 1, settled: 1, noAnswer: 1 });
});

test('the caller hears that the phone rings or declined, and nothing else', async () => {
  const replies = callReplies({ wait: () => ({}), stop: () => {} });
  assert.equal(await replies.next('secret', '', 1), undefined);
  replies.open('call', 'secret');
  replies.open('call', 'another');
  assert.equal(await replies.next('another', '', 1), undefined);
  const first = replies.next('secret', '', 1);
  for (const hidden of ['silent', 'unknown', 'blocked', 'late']) replies.tell('call', hidden);
  replies.tell('call', 'rang');
  assert.equal(await first, 'ringing');
  const second = replies.next('secret', 'ringing', 1);
  replies.tell('call', 'busy');
  replies.tell('call', 'declined');
  assert.equal(await second, 'declined');
  replies.tell('call', 'rang');
  assert.equal(await replies.next('secret', 'ringing', 1), 'declined');
});

test('an answer that is faster than Google stops the resending, and a later refusal still counts', () => {
  const receipts = callReceipts({ wait: () => ({}), stop: () => {} });
  receipts.open('phone', 'one');
  assert.ok(receipts.got('phone', 'one', 'rang'));
  receipts.expect('phone', 'one', 45, () => assert.fail('sent again'));
  assert.ok(receipts.got('phone', 'one', 'declined'));
  assert.deepEqual(receipts.counts(), { sent: 1, rang: 1, declined: 1 });
});
