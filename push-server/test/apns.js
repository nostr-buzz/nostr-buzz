import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import http2 from 'node:http2';
import test from 'node:test';

import { isNativeEndpoint, nativeBody, nativeNotice, openApns } from '../apns.js';
import { declarativeCallPush } from '../declarative-push.js';

const device = `https://api.push.apple.com/3/device/${'ab'.repeat(32)}`;

test('only Apple device addresses are native', () => {
  assert.ok(isNativeEndpoint(device));
  assert.ok(isNativeEndpoint(device.replace('api.', 'api.sandbox.')));
  assert.ok(!isNativeEndpoint('https://web.push.apple.com/QGx'));
  assert.ok(!isNativeEndpoint(`${device}/../x`));
});

test('a notice names the kind and nothing else', () => {
  const event = JSON.stringify({ t: 'e', e: { kind: 1059, id: 'secret-id', content: 'ciphertext' } });
  assert.deepEqual(nativeNotice(event, 'message'), { text: 'New message', path: '/' });
  assert.equal(nativeNotice(event, 'urgent'), undefined, 'a hang-up is silent');
  const quiet = nativeNotice(JSON.stringify({ ...JSON.parse(event), silent: 1 }), 'message');
  assert.deepEqual(quiet, { text: 'New message', path: '/', silent: true });
  assert.equal(JSON.parse(nativeBody(quiet)).aps.sound, undefined, 'sent quietly');
  assert.equal(nativeNotice(declarativeCallPush(event, 'https://nostr.buzz/'), 'urgent').text, 'Incoming call');
  assert.equal(nativeNotice(JSON.stringify({ t: 's', type: 'reply', text: 'hello' })).text, 'New reply');
  assert.equal(nativeNotice(JSON.stringify({ t: 's', type: 'constructor' })), undefined);
});

test('signs, sends, and reports devices that are gone', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const key = Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64');
  const seen = [];
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    let body = '';
    stream.on('data', (chunk) => { body += chunk; });
    stream.on('end', () => {
      seen.push({ headers, body: JSON.parse(body) });
      const bad = headers[':path'].includes('cd');
      stream.respond({ ':status': bad ? 400 : 200 });
      stream.end(bad ? '{"reason":"BadDeviceToken"}' : '');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const sessions = [];
  const send = openApns({ key, keyId: 'KEY', teamId: 'TEAM' }, () => {
    const session = http2.connect(`http://127.0.0.1:${server.address().port}`);
    sessions.push(session);
    return session;
  });
  assert.equal(await send(device, { text: 'New message', path: '/' }, 60), 200);
  assert.equal(await send(device.replaceAll('ab', 'cd'), { text: 'New message', path: '/' }, 60), 410);
  assert.equal(sessions.length, 1, 'one connection');
  assert.deepEqual(seen[0].body, { aps: { alert: { 'loc-key': 'New message' }, sound: 'default', 'thread-id': '/' }, path: '/' });
  const [head, claims, signature] = seen[0].headers.authorization.slice(7).split('.');
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey(privateKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).iss, 'TEAM');
  sessions[0].destroy();
  server.close();
  assert.equal(openApns({}), undefined);
});
