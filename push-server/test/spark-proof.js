import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { linkText, provesSparkKey } from '../spark-proof.js';

function wallet() {
  const ecdh = crypto.createECDH('secp256k1');
  ecdh.generateKeys();
  const spark = ecdh.getPublicKey('hex', 'compressed');
  const key = crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'secp256k1', d: ecdh.getPrivateKey().toString('base64url'),
      x: ecdh.getPublicKey().subarray(1, 33).toString('base64url'), y: ecdh.getPublicKey().subarray(33).toString('base64url') },
    format: 'jwk',
  });
  const sign = text => crypto.sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('hex');
  return { spark, sign };
}

const pubkey = 'a'.repeat(64);

test('the wallet that signed is accepted', () => {
  const { spark, sign } = wallet();
  assert.equal(provesSparkKey('nostr.buzz', pubkey, spark, sign(linkText('nostr.buzz', pubkey, spark))), true);
});

test('a proof does not carry over to another wallet, Nostr key or site', () => {
  const mine = wallet();
  const other = wallet();
  const proof = mine.sign(linkText('nostr.buzz', pubkey, mine.spark));
  assert.equal(provesSparkKey('nostr.buzz', pubkey, other.spark, proof), false);
  assert.equal(provesSparkKey('nostr.buzz', 'b'.repeat(64), mine.spark, proof), false);
  assert.equal(provesSparkKey('example.com', pubkey, mine.spark, proof), false);
  assert.equal(provesSparkKey('nostr.buzz', pubkey, other.spark, other.sign(linkText('nostr.buzz', pubkey, mine.spark))), false);
});

test('a missing or malformed proof is refused', () => {
  const { spark } = wallet();
  for (const proof of [undefined, '', 'zz', '0'.repeat(128), '0'.repeat(130), 7]) {
    assert.equal(provesSparkKey('nostr.buzz', pubkey, spark, proof), false);
  }
  assert.equal(provesSparkKey('nostr.buzz', pubkey, '02' + '0'.repeat(64), 'ab'.repeat(64)), false);
});
