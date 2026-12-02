import assert from 'node:assert/strict';
import { test } from 'node:test';
import { declarativeCallPush, isApplePush } from '../declarative-push.js';

test('only Safari push endpoints are treated as declarative', () => {
  assert.equal(isApplePush('https://web.push.apple.com/QGk'), true);
  assert.equal(isApplePush('https://push.apple.com/x'), true);
  assert.equal(isApplePush('https://fcm.googleapis.com/fcm/send/abc'), false);
  assert.equal(isApplePush('https://push.apple.com.example.org/x'), false);
  assert.equal(isApplePush('not a url'), false);
});

test('a call invitation is wrapped with a plain notification and keeps its payload', () => {
  const payload = JSON.stringify({ t: 'e', e: { id: 'a'.repeat(64), kind: 1059, content: 'ciphertext' } });
  const wrapped = JSON.parse(declarativeCallPush(payload, 'https://nostr.buzz'));
  assert.equal(wrapped.web_push, 8030);
  assert.equal(wrapped.mutable, true);
  assert.equal(wrapped.notification.title, 'nostr.buzz');
  assert.equal(wrapped.notification.navigate, 'https://nostr.buzz/');
  assert.deepEqual(wrapped.notification.data, JSON.parse(payload));
  // Nothing about the caller or the call is added in the clear.
  assert.deepEqual(Object.keys(wrapped.notification).sort(), ['body', 'data', 'navigate', 'requireInteraction', 'tag', 'title']);
});

test('a payload that would not fit, a bad address or bad JSON is left alone', () => {
  const big = JSON.stringify({ t: 'e', e: { content: 'x'.repeat(4000) } });
  assert.equal(declarativeCallPush(big, 'https://nostr.buzz'), undefined);
  assert.equal(declarativeCallPush('{"t":"e"}', 'http://nostr.buzz'), undefined);
  assert.equal(declarativeCallPush('{"t":"e"}', 'nonsense'), undefined);
  assert.equal(declarativeCallPush('not json', 'https://nostr.buzz'), undefined);
});
