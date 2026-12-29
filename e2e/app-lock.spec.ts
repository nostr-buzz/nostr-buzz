import { expect, type Page, test } from '@playwright/test';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools';

import { callRingKey, ringTag } from '../src/lib/calls/ringTag';
import { open, person } from './people';
import { Relay } from './relay';

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

/** Everything the app keeps on the device, as text: localStorage and the records of its databases. */
const saved = (page: Page) => page.evaluate(async () => {
  const parts = Object.entries(localStorage).map(([key, value]) => `${key}=${value}`);
  const ask = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  for (const { name } of await indexedDB.databases()) {
    if (!name) continue;
    const db = await ask(indexedDB.open(name));
    for (const store of db.objectStoreNames) {
      parts.push(JSON.stringify(await ask(db.transaction(store).objectStore(store).getAll()),
        (_key, value: unknown) => value instanceof Uint8Array ? new TextDecoder().decode(value) : value));
    }
    db.close();
  }
  return parts.join('\n');
});

const typePin = async (page: Page, pin = '1357') => {
  for (const digit of pin) await page.keyboard.press(digit);
};

async function openLockSetting(page: Page) {
  await page.goto('/settings');
  await page.getByText('Privacy & safety', { exact: true }).first().click();
}

const lockSwitch = (page: Page) => page.getByRole('switch', { name: /^App lock/ });

async function turnOn(page: Page) {
  await openLockSetting(page);
  await lockSwitch(page).click();
  await expect(page.getByRole('heading', { name: 'Choose a PIN' })).toBeVisible();
  await typePin(page);
  await expect(page.getByRole('heading', { name: 'Enter it again' })).toBeVisible();
  await typePin(page);
  await expect(page.getByText('Keys and messages, with your PIN')).toBeVisible();
}

const locked = (page: Page) => page.getByRole('heading', { name: 'Enter PIN' });

test('asks for the PIN when the app comes back', async ({ browser, contextOptions }) => {
  const relay = new Relay();
  const { page } = await open(browser, relay, contextOptions, person(relay, 'Ann'));
  await turnOn(page);
  await page.evaluate(() => {
    const now = Date.now.bind(Date);
    let state = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
    Date.now = () => now() + 120_000;
    state = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(locked(page)).toBeVisible();
  await typePin(page, '0000');
  await expect(page.getByText('Wrong PIN')).toBeVisible();
  await typePin(page);
  await expect(locked(page)).toBeHidden();
});

test('keeps keys, messages and drafts unreadable on the device while it is on', async ({ browser, contextOptions }) => {
  // Opens the whole app five times: over a minute on our runners even alone, and longer beside other jobs.
  test.slow();
  const relay = new Relay();
  const ann = person(relay, 'Ann');
  const bob = person(relay, 'Bob');
  const { page } = await open(browser, relay, contextOptions, ann);
  const box = page.getByRole('textbox', { name: 'Message', exact: true });
  const before = 'Written before the lock', after = 'Written with the lock on', draft = 'Not sent yet';

  await page.goto(`/chat/${bob.npub}`);
  await box.fill(before);
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect.poll(() => saved(page)).toContain(before);
  await expect.poll(() => saved(page)).toContain(hex(ann.secret));

  await turnOn(page);
  await page.goto(`/chat/${bob.npub}`);
  await typePin(page);
  await box.fill(after);
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText(after).last()).toBeVisible();
  await box.fill(draft);
  await expect.poll(async () => {
    const all = await saved(page);
    return [before, after, draft, ann.nsec, hex(ann.secret)].filter((text) => all.includes(text));
  }).toEqual([]);

  // Opened again with nothing on the relays: the PIN brings back what is on the device.
  relay.events.splice(0, relay.events.length, ...relay.events.filter((event) => event.kind !== 1059));
  await page.evaluate(() => sessionStorage.clear());
  await page.addInitScript(() => sessionStorage.clear());
  await page.reload();
  await expect(locked(page)).toBeVisible();
  await typePin(page);
  await expect(page.getByText(before).last()).toBeVisible();
  await expect(page.getByText(after).last()).toBeVisible();
  await expect(box).toHaveText(draft);

  // Off: everything is as it was before.
  await page.goto('/settings');
  await expect(locked(page)).toBeVisible();
  await typePin(page);
  await page.getByText('Privacy & safety', { exact: true }).first().click();
  await lockSwitch(page).click();
  await expect(page.getByRole('heading', { name: 'Enter your PIN' })).toBeVisible();
  await typePin(page);
  await expect(lockSwitch(page)).not.toBeChecked();
  const all = await saved(page);
  for (const text of [before, after, draft, ann.nsec]) expect(all).toContain(text);
});

test('a forgotten PIN removes what was locked', async ({ browser, contextOptions }) => {
  const relay = new Relay();
  const { page } = await open(browser, relay, contextOptions);
  const ann = person(relay, 'Ann');
  const bob = person(relay, 'Bob');
  // Not on a page of the app: on a slow computer it is still starting, and would write its own "nobody" over this.
  await page.goto('/robots.txt');
  await page.evaluate(({ pubkey, nsec }) => {
    localStorage.setItem('nostr:login', JSON.stringify([{ id: `nsec:${pubkey}`, type: 'nsec', pubkey, createdAt: new Date().toISOString(), data: { nsec } }]));
  }, { pubkey: ann.pubkey, nsec: ann.nsec });
  await page.goto(`/chat/${bob.npub}`);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('A secret');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect.poll(() => saved(page)).toContain('A secret');
  await turnOn(page);
  await page.addInitScript(() => sessionStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: 'Forgot PIN?' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('button', { name: /^(Join|Log in|Get started|Start)/ }).first()).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();
  const all = await saved(page);
  expect(all).not.toContain('A secret');
  expect(all).not.toContain('nostrBuzzVault');
});

test('with the lock on, a call from someone known still rings and others do not', async ({ browser, contextOptions }) => {
  const relay = new Relay();
  const bob = person(relay, 'Bob');
  const ann = person(relay, 'Ann', [bob]);
  const { context, page } = await open(browser, relay, { ...contextOptions, serviceWorkers: 'allow' }, ann);
  await context.grantPermissions(['notifications']);
  await turnOn(page);
  await expect.poll(async () => (await saved(page)).includes(callRingKey(hex(ann.secret), bob.pubkey)), { timeout: 20_000 }).toBe(true);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  // A page of the same site without the app: nothing but the worker is running.
  await page.goto('/icons/sky/manifest.webmanifest');
  await worker.evaluate(() => new Promise<void>((resolve) => {
    const request = indexedDB.open('nostr-buzz-push');
    request.onsuccess = () => {
      const tx = request.result.transaction('kv', 'readwrite');
      const state = tx.objectStore('kv').get('state');
      state.onsuccess = () => tx.objectStore('kv').put({ ...state.result, enabled: true }, 'state');
      tx.oncomplete = () => { request.result.close(); resolve(); };
    };
  }));

  const devtools = await context.newCDPSession(page);
  const registration = new Promise<string>((resolve) => {
    devtools.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => { if (registrations[0]) resolve(registrations[0].registrationId); });
  });
  await devtools.send('ServiceWorker.enable');
  const push = async (key: string, phase: 'offer' | 'end', callId: string) => {
    const secret = generateSecretKey();
    const at = Math.floor(Date.now() / 1000);
    const event = finalizeEvent({ kind: 1059, created_at: at, content: 'unreadable here', tags: [['p', ann.pubkey], ['expiration', String(at + 45)],
      ringTag(key, { phase, callId, video: false, from: bob.pubkey }, ann.pubkey, at, at + 45)] }, secret);
    await devtools.send('ServiceWorker.deliverPushMessage', { origin: new URL(page.url()).origin, registrationId: await registration, data: JSON.stringify({ t: 'e', e: event }) });
  };
  // What the worker shows is noted as it does: asked too early, Chrome's own list stays empty.
  type Worker = { registration: ServiceWorkerRegistration; shown?: string[] };
  await worker.evaluate(() => {
    const scope = self as unknown as Worker;
    const show = scope.registration.showNotification;
    scope.shown = [];
    scope.registration.showNotification = (title, options) => {
      scope.shown?.push(`${title}: ${options?.body ?? ''}`);
      return show(title, options);
    };
  });
  const shown = () => worker.evaluate(() => (self as unknown as Worker).shown);

  const bobKey = callRingKey(hex(bob.secret), ann.pubkey);
  const callId = getPublicKey(generateSecretKey());
  await push(bobKey, 'offer', callId);
  await expect.poll(shown).toEqual([expect.stringMatching(/: 📞 Incoming voice call$/)]);
  // Chrome lists a notification a moment after showing it.
  await page.waitForTimeout(1500);
  const ringing = () => worker.evaluate(async () => (await (self as unknown as Worker).registration.getNotifications()).length);
  expect(await ringing()).toBe(1);
  await push(bobKey, 'end', callId);
  await expect.poll(ringing).toBe(0);

  await push(callRingKey(hex(generateSecretKey()), ann.pubkey), 'offer', getPublicKey(generateSecretKey()));
  await expect.poll(async () => (await shown())?.at(-1)).toBe('New message: ');
});
