import { type Browser, test } from '@playwright/test';
import { finalizeEvent, type UnsignedEvent } from 'nostr-tools';
import { wrapEvent } from 'nostr-tools/nip59';

import { open, person, type Person } from './people';
import { Relay } from './relay';

/**
 * Takes the first page's pictures of the app (src/assets/landing), with made-up people. Not a test:
 *
 *   npx vite build && PICTURES=1 npx playwright test landing-pictures --project=phone
 *
 * then `cwebp -q 82` turns each PNG of test-results/landing into its WebP.
 */
test.skip(!process.env.PICTURES, 'only to make pictures');
test.use({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 });

const now = Math.floor(Date.now() / 1000);

function world() {
  const relay = new Relay();
  const leo = person(relay, 'Leo'), nora = person(relay, 'Nora'), sam = person(relay, 'Sam'), ada = person(relay, 'Ada');
  const maya = person(relay, 'Maya', [leo, nora, sam, ada]);
  for (const other of [leo, nora, sam, ada]) {
    relay.publish(finalizeEvent({ kind: 3, created_at: now - 3000, content: '', tags: [['p', maya.pubkey]] }, other.secret));
  }
  const say = (from: Person, to: Person, minutesAgo: number, content: string) => {
    const message = { kind: 14, created_at: now - minutesAgo * 60, content, tags: [['p', to.pubkey]] } satisfies Partial<UnsignedEvent>;
    for (const inbox of [from, to]) relay.publish(wrapEvent(message, from.secret, inbox.pubkey));
  };
  say(ada, maya, 190, 'The photos from the workshop are ready');
  say(sam, maya, 95, 'Thanks for the coffee!');
  say(maya, nora, 62, 'See you at the market on Sunday');
  say(nora, maya, 60, 'Perfect, I will bring the honey 🍯');
  say(leo, maya, 14, 'Hey! Are we still on for tonight?');
  say(maya, leo, 13, 'Yes! 8 at my place');
  say(maya, leo, 12, 'Nora is coming too');
  say(leo, maya, 9, 'Great, I will call you on the way');
  say(maya, leo, 7, 'Bring your board games 🎲');
  say(leo, maya, 2, 'Already packed 😄');
  const post = (who: Person, minutesAgo: number, content: string) => {
    const event = finalizeEvent({ kind: 1, created_at: now - minutesAgo * 60, content, tags: [] }, who.secret);
    relay.publish(event);
    for (const fan of [leo, nora, sam, ada, maya].slice(0, 2 + (minutesAgo % 3))) {
      relay.publish(finalizeEvent({ kind: 7, created_at: now - 60, content: '+', tags: [['e', event.id], ['p', who.pubkey]] }, fan.secret));
    }
    return event;
  };
  post(ada, 140, 'Reading in the park until the sun goes down.');
  post(sam, 75, 'Small win of the day: fixed the old radio with one new wire.');
  post(leo, 41, 'What is the best board game for five people? Asking for tonight.');
  post(nora, 18, 'First jars of the season are ready. The bees did all the work, I only said thank you 🐝');
  return { relay, maya, leo };
}

async function take(browser: Browser, colorScheme: 'light' | 'dark') {
  const { relay, maya, leo } = world();
  const { page } = await open(browser, relay, { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme, reducedMotion: 'reduce', serviceWorkers: 'block' }, maya);
  const picture = async (name: string) => {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `test-results/landing/${name}-${colorScheme}.png`, animations: 'disabled' });
  };
  await page.goto('/');
  await page.getByText('Already packed').first().waitFor();
  // The key reminder, then the one for notifications.
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Later' }).click();
  await picture('chats');
  await page.goto(`/chat/${leo.npub}`);
  await page.getByText('Bring your board games').first().waitFor();
  await picture('chat');
  await page.goto('/social');
  await page.getByRole('heading', { name: 'Get started' }).locator('xpath=ancestor::*[.//button][1]').getByRole('button').first().click();
  for (const card of ['Best posts you missed', 'Your 2026 Wrapped']) {
    const close = page.getByText(card).locator('xpath=ancestor::*[.//button][1]').getByRole('button').last();
    if (await close.isVisible()) await close.click();
  }
  await page.getByText('First jars of the season').first().waitFor();
  await picture('hive');
}

for (const scheme of ['light', 'dark'] as const) test(scheme, ({ browser }) => take(browser, scheme));
