import assert from 'node:assert/strict';
import test from 'node:test';

import { networkOf, openBudget } from '../network.js';

test('an IPv6 customer is one network however many addresses it uses', () => {
  assert.equal(networkOf('2a02:c207:2383:3432::1'), '2a02:c207:2383:3432::/64');
  assert.equal(networkOf('2a02:c207:2383:3432:ffff:1:2:3'), '2a02:c207:2383:3432::/64');
  assert.equal(networkOf('2a02:c207:2383:3433::1'), '2a02:c207:2383:3433::/64');
  assert.equal(networkOf('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(networkOf('::1'), '0:0:0:0::/64');
});

test('an IPv4 address is its own network, mapped or not', () => {
  assert.equal(networkOf('203.0.113.7'), '203.0.113.7');
  assert.equal(networkOf('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(networkOf(''), '');
});

test('a budget refuses past its limit and opens again with the next window', () => {
  let at = 1_000;
  const budget = openBudget(() => at);
  for (let i = 0; i < 20; i++) assert.equal(budget.take('a', 20, 60_000), true);
  assert.equal(budget.take('a', 20, 60_000), false);
  assert.equal(budget.take('b', 20, 60_000), true);
  at += 60_000;
  assert.equal(budget.take('a', 20, 60_000), true);
  at += 60_000;
  budget.sweep();
  assert.equal(budget.size, 0);
});
