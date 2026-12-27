import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { bytesToHex } from '@noble/hashes/utils.js';
import { expect, it } from 'vitest';

import { callRingKey, openRing, ringTag, type RingNote } from './ringTag';

const person = () => {
  const secret = generateSecretKey();
  return { secret: bytesToHex(secret), pubkey: getPublicKey(secret) };
};
const ann = person(), bob = person(), eve = person();
const AT = 1_800_000_000;
const callId = 'c'.repeat(64);
const wrap = (tag: string[], recipient = bob.pubkey, at = AT, until = AT + 45) => ({ created_at: at, tags: [['p', recipient], ['expiration', String(until)], tag] });
const offer: RingNote = { phase: 'offer', callId, video: true, from: ann.pubkey };

it('tells the person called who is calling, with a key both sides make alone', () => {
  const key = callRingKey(ann.secret, bob.pubkey);
  expect(callRingKey(bob.secret, ann.pubkey)).toBe(key);
  const keys = { [eve.pubkey]: callRingKey(bob.secret, eve.pubkey), [ann.pubkey]: key };
  expect(openRing(wrap(ringTag(key, offer, bob.pubkey, AT, AT + 45)), bob.pubkey, keys)).toEqual({ peer: ann.pubkey, note: offer });
});

it('does not ring for a stranger, for someone else, or at another time', () => {
  const keys = { [ann.pubkey]: callRingKey(bob.secret, ann.pubkey) };
  const stranger = ringTag(callRingKey(eve.secret, bob.pubkey), { ...offer, from: ann.pubkey }, bob.pubkey, AT, AT + 45);
  expect(openRing(wrap(stranger), bob.pubkey, keys)).toBeUndefined();
  const real = ringTag(keys[ann.pubkey], offer, bob.pubkey, AT, AT + 45);
  expect(openRing(wrap(real, bob.pubkey, AT + 100, AT + 145), bob.pubkey, keys)).toBeUndefined();
  expect(openRing(wrap(real), ann.pubkey, keys)).toBeUndefined();
  const pretending = ringTag(keys[ann.pubkey], { ...offer, from: bob.pubkey }, bob.pubkey, AT, AT + 45);
  expect(openRing(wrap(pretending), bob.pubkey, keys)).toBeUndefined();
});
