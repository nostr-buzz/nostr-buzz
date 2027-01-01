import assert from 'node:assert/strict';
import test from 'node:test';

import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { naddrEncode, noteEncode, npubEncode, nsecEncode } from 'nostr-tools/nip19';

import { openShareCards } from '../share-cards.js';

const key = generateSecretKey();
const pubkey = getPublicKey(key);
const sign = (kind, content, tags = []) => finalizeEvent({ kind, content, tags, created_at: 1_700_000_000 }, key);
const profile = sign(0, JSON.stringify({ name: 'Ann "<b>', about: 'Bees & honey', picture: 'https://pics.example/ann.jpg' }));
const relay = (...events) => {
  const asked = [];
  return { asked, ask: async (filter) => { asked.push(filter); return [profile, ...events].filter((event) => filter.ids ? filter.ids.includes(event.id) : filter.kinds.includes(event.kind)); } };
};

test('a post shows its author, words and picture, with nothing from it read as HTML', async () => {
  const post = sign(1, 'Look <script>alert(1)</script> https://pics.example/bee.png');
  const { ask, asked } = relay(post);
  const { page: card } = openShareCards(ask);
  const html = await card(`/${noteEncode(post.id)}`);
  assert.match(html, /og:title" content="Ann &#34;&#60;b&#62; on nostr\.buzz"/);
  assert.match(html, /og:description" content="Look &#60;script&#62;alert\(1\)&#60;\/script&#62;"/);
  assert.match(html, /og:image" content="https:\/\/pics\.example\/bee\.png"/);
  assert.doesNotMatch(html, /<script/);
  const before = asked.length;
  await card(`/${noteEncode(post.id)}`);
  assert.equal(asked.length, before, 'asked once');
});

test('a profile and an article show their own names', async () => {
  const article = sign(30023, 'Long text', [['d', 'bees'], ['title', 'On bees'], ['summary', 'Short'], ['image', 'javascript:alert(1)']]);
  const { page: card } = openShareCards(relay(article).ask);
  assert.match(await card(`/${npubEncode(pubkey)}`), /og:description" content="Bees &#38; honey"/);
  const html = await card(`/${naddrEncode({ kind: 30023, pubkey, identifier: 'bees' })}`);
  assert.match(html, /og:title" content="On bees"/);
  assert.doesNotMatch(html, /javascript:/);
});

test('sensitive, forged and unknown things show nothing of theirs', async () => {
  const hidden = sign(1, 'Private parts https://pics.example/x.png', [['content-warning', '']]);
  // Through JSON, as from a relay: a plain copy would keep the mark of having been checked.
  const forged = { ...JSON.parse(JSON.stringify(sign(1, 'Real'))), content: 'Forged' };
  const { page: card } = openShareCards(relay(hidden, forged).ask);
  assert.doesNotMatch(await card(`/${noteEncode(hidden.id)}`), /Private parts|pics\.example/);
  assert.match(await card(`/${noteEncode(forged.id)}`), /og:title" content="nostr\.buzz"/);
  const secret = nsecEncode(key);
  assert.doesNotMatch(await card(`/${secret}`), new RegExp(secret));
});
