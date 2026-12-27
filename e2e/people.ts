import type { Browser, BrowserContext, BrowserContextOptions, Page } from '@playwright/test';
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools';

import type { Relay } from './relay';

const INBOX = ['wss://relay.nostr.buzz/', 'wss://relay.ditto.pub/'];

export interface Person {
  name: string;
  secret: Uint8Array;
  pubkey: string;
  npub: string;
  nsec: string;
}

/** Someone with a profile and an inbox already on the relays. */
export function person(relay: Relay, name: string, follows: Person[] = []): Person {
  const secret = generateSecretKey();
  const pubkey = getPublicKey(secret);
  const created_at = Math.floor(Date.now() / 1000) - 3600;
  relay.publish(finalizeEvent({ kind: 0, created_at, tags: [], content: JSON.stringify({ name }) }, secret));
  relay.publish(finalizeEvent({ kind: 10050, created_at, content: '', tags: INBOX.map((url) => ['relay', url]) }, secret));
  relay.publish(finalizeEvent({ kind: 3, created_at, content: '', tags: follows.map((other) => ['p', other.pubkey]) }, secret));
  return { name, secret, pubkey, npub: nip19.npubEncode(pubkey), nsec: nip19.nsecEncode(secret) };
}

/** A page in a browser of its own, on the test relay. With `who`, already logged in. */
export async function open(browser: Browser, relay: Relay, options: BrowserContextOptions, who?: Person): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext(options);
  await relay.serve(context);
  if (who) {
    await context.addInitScript(({ pubkey, nsec }) => {
      if (localStorage.getItem('nostr:login')) return;
      localStorage.setItem('nostr:login', JSON.stringify([{ id: `nsec:${pubkey}`, type: 'nsec', pubkey, createdAt: new Date().toISOString(), data: { nsec } }]));
    }, { pubkey: who.pubkey, nsec: who.nsec });
  }
  return { context, page: await context.newPage() };
}
