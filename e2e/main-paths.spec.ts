import { expect, test } from '@playwright/test';
import { finalizeEvent } from 'nostr-tools';

import { open, person } from './people';
import { Relay } from './relay';

test('logs in with a secret key', async ({ browser, contextOptions }) => {
  const relay = new Relay();
  const ann = person(relay, 'Ann');
  const { page } = await open(browser, relay, contextOptions);
  await page.goto('/');
  await page.getByRole('button', { name: /^(Join|Log in|Get started|Start)/ }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'I have an account' }).click();
  await dialog.getByLabel('Your secret key').fill(ann.nsec);
  await dialog.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByPlaceholder('Search chats and messages')).toBeVisible();
});

test('publishes a post that others see', async ({ browser, contextOptions, isMobile }) => {
  const relay = new Relay();
  const ann = person(relay, 'Ann');
  const bob = person(relay, 'Bob', [ann]);
  const words = 'Hello from the browser test';
  const { page } = await open(browser, relay, contextOptions, ann);
  await page.goto('/social');
  if (isMobile) await page.getByRole('button', { name: 'New post' }).click();
  await page.getByPlaceholder('What is happening?').last().fill(words);
  await page.getByRole('button', { name: 'Post', exact: true }).last().click();
  await expect.poll(() => relay.events.some((event) => event.kind === 1 && event.pubkey === ann.pubkey && event.content === words)).toBe(true);

  const other = await open(browser, relay, contextOptions, bob);
  await other.page.goto('/social');
  await expect(other.page.getByRole('article').filter({ hasText: words })).toBeVisible();
});

test('sends an encrypted message and gets an answer', async ({ browser, contextOptions }) => {
  const relay = new Relay();
  const ann = person(relay, 'Ann');
  const bob = person(relay, 'Bob', [ann]);
  relay.publish(finalizeEvent({ kind: 3, created_at: Math.floor(Date.now() / 1000), content: '', tags: [['p', bob.pubkey]] }, ann.secret));
  const [a, b] = [await open(browser, relay, contextOptions, ann), await open(browser, relay, contextOptions, bob)];
  await Promise.all([a.page.goto(`/chat/${bob.npub}`), b.page.goto(`/chat/${ann.npub}`)]);

  await a.page.getByRole('textbox', { name: 'Message', exact: true }).fill('Are you there?');
  await a.page.getByRole('button', { name: 'Send message' }).click();
  await expect(b.page.getByText('Are you there?').last()).toBeVisible();
  expect(relay.events.some((event) => event.content.includes('Are you there?'))).toBe(false);

  await b.page.getByRole('textbox', { name: 'Message', exact: true }).fill('Here I am');
  await b.page.getByRole('button', { name: 'Send message' }).click();
  await expect(a.page.getByText('Here I am').last()).toBeVisible();
});
