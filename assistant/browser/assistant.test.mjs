import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { chromium, firefox, webkit } from 'playwright';
import { configFrom } from '../api/config.mjs';
import { createAssistant } from '../api/server.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const dist = process.env.ASSISTANT_TEST_DIST || path.join(root, 'dist');
const widget = 'https://assistant.test',
  landing = 'https://landing.test';
const reference = {
  id: 'nip-01',
  title: 'NIP-01 · Basic protocol',
  url: 'https://github.com/nostr-protocol/nips/blob/master/01.md',
  text: 'Clients publish signed events to relays over WebSockets.',
  version: 'fixture',
  updatedAt: '2026-01-01',
};
const types = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

const engines = { chromium, firefox, webkit };
for (const name of (process.env.ASSISTANT_TEST_BROWSERS || 'chromium').split(',')) {
  test(name + ' isolated landing assistant and anonymous streaming API', { timeout: 120000 }, async (t) => {
    const requests = [];
    const provider = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks));
      requests.push(payload);
      const question = payload.messages.at(-1).content;
      if (question.includes('provider unavailable')) {
        res.writeHead(503).end();
        return;
      }
      const answer = question.includes('فارسی')
        ? 'نستر یک پروتکل باز است.'
        : 'Nostr lets independent apps exchange signed messages. Your client sends events to relays, and other clients can read and verify them.';
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const piece of [answer.slice(0, 30), answer.slice(30)]) {
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: piece } }] }) + '\n\n');
      }
      res.end('data: [DONE]\n\n');
    });
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    t.after(() => {
      provider.closeAllConnections();
      provider.close();
    });
    const config = configFrom({
      ASSISTANT_ENABLED: 'true',
      ASSISTANT_WIDGET_ORIGIN: widget,
      ASSISTANT_LANDING_ORIGIN: landing,
      ASSISTANT_ADMIN_SECRET: randomBytes(32).toString('hex'),
      ASSISTANT_STATE_DB: ':memory:',
      ASSISTANT_LLM_MODEL: 'test',
      ASSISTANT_LLM_BASE_URL: 'http://127.0.0.1:' + provider.address().port,
    });
    // The unavailable worker is deliberately separate from the functioning text provider.
    config.voiceEnabled = true;
    const service = createAssistant({
      config,
      retrieve: () => [reference],
      voice: {
        create: async () => {
          throw Error('No voice provider');
        },
        close: async () => {},
        interrupt: async () => {},
      },
    });
    service.server.listen(0, '127.0.0.1');
    await once(service.server, 'listening');
    t.after(() => service.close());
    const browser = await engines[name].launch(
      name === 'chromium' ? { channel: process.env.ASSISTANT_TEST_CHROME_CHANNEL || undefined } : {},
    );
    t.after(() => browser.close());
    async function openPage(mobile = false) {
      const context = await browser.newContext({
        viewport: mobile ? { width: 360, height: 740 } : { width: 1280, height: 900 },
        colorScheme: mobile ? 'dark' : 'light',
        serviceWorkers: 'block',
      });
      const urls = [];
      const headers = [];
      await context.route('**/*', async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        urls.push(url.href);
        if (![landing, widget].includes(url.origin)) return route.abort();
        if (url.origin === widget && url.pathname.startsWith('/api/assistant/')) {
          const incoming = await req.allHeaders();
          headers.push({ path: url.pathname, headers: incoming });
          const res = await fetch('http://127.0.0.1:' + service.server.address().port + url.pathname, {
            method: req.method(),
            headers: {
              ...(incoming.origin && { origin: incoming.origin }),
              ...(incoming.authorization && { authorization: incoming.authorization }),
              ...(incoming['content-type'] && { 'content-type': incoming['content-type'] }),
            },
            body: req.postData() ?? undefined,
          });
          await route.fulfill({
            status: res.status,
            headers: Object.fromEntries(res.headers),
            body: Buffer.from(await res.arrayBuffer()),
          });
          return;
        }
        if (url.origin === widget && url.pathname !== '/assistant.html' && !url.pathname.startsWith('/assets/nostrai-'))
          return route.abort();
        const file = path.resolve(dist, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
        if (!file.startsWith(dist + path.sep)) return route.abort();
        try {
          await route.fulfill({
            body: await readFile(file),
            contentType: types[path.extname(file)] || 'application/octet-stream',
          });
        } catch {
          await route.fulfill({ status: 404 });
        }
      });
      const page = await context.newPage();
      await page.goto(landing);
      const launcher = page.getByRole('button', { name: 'Nostr AI', exact: true });
      await launcher.waitFor();
      assert.deepEqual(
        urls.filter((url) => url.startsWith(widget)),
        [widget + '/api/assistant/config'],
      );
      assert.equal(await page.locator('iframe').count(), 0);
      assert.equal(urls.some(href => new URL(href).pathname.startsWith('/assets/nostrai-')), false);
      await launcher.click();
      const frame = page.frameLocator('iframe[title="Nostr AI"]');
      await frame.getByRole('heading', { name: 'Nostr AI' }).waitFor();
      assert.ok(urls.some(href => href.startsWith(widget + '/assets/nostrai-')));
      assert.ok(!urls.some(href => href.startsWith(landing + '/assets/nostrai-')));
      return { page, frame, launcher, context, urls, headers };
    }
    const a = await openPage();
    const screenshot = async (view, page) => {
      if (name !== 'chromium' || !process.env.ASSISTANT_SCREENSHOT_DIR) return;
      await mkdir(process.env.ASSISTANT_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: path.join(process.env.ASSISTANT_SCREENSHOT_DIR, view + '.png'),
        animations: 'disabled',
      });
    };
    assert.equal(a.urls.filter((url) => url.includes('/sessions') || url.includes('/voice')).length, 0);
    assert.ok(!a.urls.some((href) => new URL(href).pathname.startsWith('/assets/nostrai-voice-')));
    assert.equal(
      await a.page.frames()[1].evaluate(() => {
        try {
          return typeof parent.document !== 'undefined';
        } catch {
          return false;
        }
      }),
      false,
    );
    await a.frame.getByRole('button', { name: 'What is Nostr?', exact: true }).click();
    await a.frame.getByRole('button', { name: 'Copy answer', exact: true }).waitFor();
    assert.ok(requests[0].messages.at(-1).content.includes(reference.text));
    await a.frame.getByRole('link', { name: reference.title }).waitFor();
    await screenshot('desktop', a.page);
    const input = a.frame.getByRole('textbox', { name: 'Your message' });
    await input.fill('فارسی');
    await a.frame.getByRole('button', { name: 'Send message', exact: true }).click();
    await a.frame.getByText('نستر یک پروتکل باز است.').waitFor();
    assert.ok(requests[1].messages.some((m) => m.role === 'assistant' && m.content.startsWith('Nostr lets')));
    await input.fill('nsec1testkey0000');
    await input.press('Enter');
    await a.frame.getByRole('alert').filter({ hasText: 'Remove private keys' }).waitFor();
    assert.equal(requests.length, 2);
    await a.frame.getByRole('button', { name: 'Minimize assistant' }).click();
    await a.launcher.click();
    await a.frame.getByText('نستر یک پروتکل باز است.').waitFor();
    if (name === 'chromium') {
      const cdp = await a.context.newCDPSession(a.page);
      const { targetInfo } = await cdp.send('Target.getTargetInfo');
      // A missing worker loads the SDK on demand and returns the visitor to the same text conversation.
      await a.frame.getByRole('button', { name: 'Voice', exact: true }).click();
      const language = a.frame.getByRole('combobox', { name: 'Spoken language' });
      assert.equal(await language.inputValue(), 'en');
      await language.selectOption('fa');
      assert.ok(!a.urls.some((href) => href.startsWith(widget + '/assets/nostrai-voice-')));
      assert.ok(!a.urls.includes(widget + '/api/assistant/voice'));
      await a.frame.getByRole('button', { name: 'Cancel', exact: true }).click();
      await a.frame.getByRole('button', { name: 'Voice', exact: true }).click();
      assert.equal(await language.inputValue(), 'fa');
      await a.frame.getByRole('button', { name: 'Start voice', exact: true }).click();
      await a.frame.getByRole('alert').filter({ hasText: 'Voice is unavailable' }).waitFor();
      assert.ok(a.urls.some((href) => href.startsWith(widget + '/assets/nostrai-voice-')));
      await a.frame.getByRole('button', { name: 'Stop response' }).waitFor({ state: 'hidden' });
      await cdp.send('Browser.setPermission', {
        browserContextId: targetInfo.browserContextId,
        origin: landing,
        embeddedOrigin: widget,
        permission: { name: 'microphone' },
        setting: 'denied',
      });
      assert.equal(
        await a.frame
          .locator('body')
          .evaluate(async () => (await navigator.permissions.query({ name: 'microphone' })).state),
        'denied',
      );
      await a.frame.getByRole('button', { name: 'Voice', exact: true }).click();
      await language.selectOption('');
      await a.frame.getByRole('button', { name: 'Start voice', exact: true }).press('Enter');
      await a.frame.getByRole('alert').filter({ hasText: 'Microphone access was denied' }).waitFor();
      await a.frame.getByRole('button', { name: 'Stop response' }).waitFor({ state: 'hidden' });
    }
    await input.fill('provider unavailable');
    await input.press('Enter');
    await a.frame
      .getByRole('alert')
      .filter({ hasText: /temporarily unavailable|Text provider unavailable|interrupted|Could not finish/i })
      .waitFor();
    await a.frame.getByRole('button', { name: 'Reset conversation' }).click();
    await a.frame.getByRole('button', { name: 'Clear', exact: true }).click();
    await a.frame.getByRole('button', { name: 'What is Nostr?', exact: true }).waitFor();
    assert.ok(a.headers.every(({ headers }) => !headers.cookie));
    const b = await openPage(true);
    const bounds = await b.page.locator('dialog').boundingBox();
    assert.equal(bounds.width, 360);
    assert.ok(bounds.height <= 740 && bounds.height >= 730);
    assert.equal(await b.frame.locator('body').evaluate((el) => el.scrollWidth <= innerWidth), true);
    await screenshot('mobile', b.page);
    await b.frame.getByRole('button', { name: 'Voice', exact: true }).click();
    const consent = b.frame.getByRole('button', { name: 'Start voice', exact: true });
    const startBounds = await consent.boundingBox();
    assert.ok(startBounds && startBounds.y >= 0 && startBounds.y + startBounds.height <= bounds.height);
    assert.ok(await b.frame.locator('body').evaluate((el) => el.scrollWidth <= innerWidth));
    await b.frame.getByRole('button', { name: 'Cancel', exact: true }).click();
    await b.context.close();
    await a.context.close();
  });
}
