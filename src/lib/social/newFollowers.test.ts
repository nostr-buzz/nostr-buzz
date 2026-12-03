import { beforeEach, expect, it } from 'vitest';

import { newFollowers, noteFollowers, readFollowerRecord, writeFollowerRecord } from './newFollowers';

const owner = 'a'.repeat(64);
const alice = 'b'.repeat(64);
const bob = 'c'.repeat(64);
const list = (pubkey: string, created_at: number) => ({ id: pubkey.slice(0, 1).repeat(64), pubkey, created_at });
const NOW = 1_800_000_000;

beforeEach(() => localStorage.clear());

it('treats everyone found on the first look as already following', () => {
  const record = noteFollowers(undefined, owner, [list(alice, NOW - 500), list(bob, NOW - 100)], NOW);
  expect(newFollowers(record)).toEqual([]);
  expect(record.checked).toBe(NOW - 100);
});

it('shows a person first seen later as a new follower, dated by their list', () => {
  const first = noteFollowers(undefined, owner, [list(alice, NOW - 500)], NOW);
  const next = noteFollowers(first, owner, [list(alice, NOW - 50), list(bob, NOW - 20)], NOW);
  expect(newFollowers(next)).toEqual([{ pubkey: bob, at: NOW - 20, id: 'c'.repeat(64) }]);
  // An existing follower who only published their list again is not announced.
  expect(newFollowers(next).some(follower => follower.pubkey === alice)).toBe(false);
  expect(next.checked).toBe(NOW - 20);
});

it('does not announce the same follower twice', () => {
  const first = noteFollowers(undefined, owner, [list(alice, NOW - 500)], NOW);
  const second = noteFollowers(first, owner, [list(bob, NOW - 20)], NOW);
  const third = noteFollowers(second, owner, [list(bob, NOW - 5)], NOW);
  expect(newFollowers(third)).toEqual([{ pubkey: bob, at: NOW - 20, id: 'c'.repeat(64) }]);
});

it('ignores the account itself, bad keys, and does not trust a date in the future', () => {
  const first = noteFollowers(undefined, owner, [list(alice, NOW - 500)], NOW);
  const next = noteFollowers(first, owner, [list(owner, NOW - 1), list('not-a-key', NOW - 1), list(bob, NOW + 9999)], NOW);
  expect(newFollowers(next)).toEqual([{ pubkey: bob, at: NOW, id: 'c'.repeat(64) }]);
  expect(next.checked).toBe(NOW);
});

it('keeps the record between visits and survives a damaged one', () => {
  const record = noteFollowers(undefined, owner, [list(alice, NOW - 500)], NOW);
  writeFollowerRecord(owner, record);
  expect(readFollowerRecord(owner)).toEqual(record);
  expect(readFollowerRecord(bob)).toBeUndefined();
  localStorage.setItem(`nostr-buzz:followers:${owner}`, '{broken');
  expect(readFollowerRecord(owner)).toBeUndefined();
});
