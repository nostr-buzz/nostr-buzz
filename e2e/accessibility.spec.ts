import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { finalizeEvent } from 'nostr-tools';

import { open, person } from './people';
import { Relay } from './relay';

const PAGES = ['/', '/social', '/social/today', '/social/explore', '/social/notifications', '/social/live', '/more', '/settings', '/wallet', '/meeting', 'chat', 'profile'];

/** What a machine can tell about WCAG 2.1 AA: names, roles, contrast, order. */
for (const path of PAGES) {
  test(`${path} has no accessibility faults, light and dark`, async ({ browser, contextOptions }) => {
    const relay = new Relay();
    const bob = person(relay, 'Bob');
    const ann = person(relay, 'Ann', [bob]);
    const post = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000) - 600, tags: [['t', 'bees']], content: 'A note about #bees' }, bob.secret);
    relay.publish(post);
    relay.publish(finalizeEvent({ kind: 7, created_at: post.created_at + 60, tags: [['e', post.id], ['p', bob.pubkey]], content: '+' }, ann.secret));
    const { page } = await open(browser, relay, { ...contextOptions, reducedMotion: 'reduce' }, ann);
    await page.goto(path === 'chat' ? `/chat/${bob.npub}` : path === 'profile' ? `/${bob.npub}` : path);
    await expect(page.locator('main:visible, h1:visible, textarea:visible').first()).toBeVisible();
    await page.waitForTimeout(1500);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.waitForTimeout(400);
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        // Still experimental in axe: it takes the letter in a drawn avatar for the button's label.
        .disableRules('label-content-name-mismatch')
        .analyze();
      const found = violations.map(({ id, help, nodes }) => [`${colorScheme}, ${id}: ${help}`, ...nodes.slice(0, 5).flatMap((node) =>
        [node.html.slice(0, 220), (node.any[0] ?? node.all[0] ?? node.none[0])?.message ?? ''])].join('\n  '));
      expect(found).toEqual([]);
    }
  });
}
