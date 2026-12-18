/**
 * Private, short-lived WebRTC negotiation. NIP-59 wraps ordinary NIP-17
 * messages to disposable device identities, never to a signed-in account.
 * The invitation secret is only in the URL fragment and encrypted messages.
 */
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, verifyEvent, type NostrEvent } from 'nostr-tools';
import { decrypt, encrypt, getConversationKey } from 'nostr-tools/nip44';
import { createRumor, createSeal } from 'nostr-tools/nip59';
import { SimplePool } from 'nostr-tools/pool';
import { bytesToHex } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { z } from 'zod';
import { DEFAULT_INBOX_RELAYS } from '@/lib/dm/relays';

export const CONNECT_PATH = '/buzz-connect';
export const PAIRING_EXPIRED = 'Code expired. Make a new one.';
const RELAYS = [...DEFAULT_INBOX_RELAYS];
const TTL = 5 * 60;
const now = () => Math.floor(Date.now() / 1000);
const hex = z.string().regex(/^[0-9a-f]{64}$/);
const inviteSchema = z.object({ host: hex, secret: hex, expires: z.number().int().positive() });
export type Invite = z.infer<typeof inviteSchema>;

const signalSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join') }),
  z.object({ type: z.literal('offer'), sdp: z.string().min(1).max(24_000) }),
  z.object({ type: z.literal('answer'), sdp: z.string().min(1).max(24_000) }),
  z.object({ type: z.literal('decline') }),
]);
export type Signal = z.infer<typeof signalSchema>;
const envelope = z.object({
  protocol: z.literal('buzz-connect-webrtc-v1'),
  secret: hex,
  expires: z.number().int(),
  signal: signalSchema,
});
const eventFields = z.object({
  id: hex, pubkey: hex, kind: z.number().int(), created_at: z.number().int(),
  tags: z.array(z.array(z.string())), content: z.string().max(90_000),
});
const signedEvent = eventFields.extend({ sig: z.string().regex(/^[0-9a-f]{128}$/) });

export function makeInvite(key: Uint8Array): Invite {
  return { host: getPublicKey(key), secret: bytesToHex(crypto.getRandomValues(new Uint8Array(32))), expires: now() + TTL };
}

export function inviteCode(invite: Invite): string {
  return ['bc1', invite.host, invite.secret, invite.expires].join('.');
}

export function readInvite(input: string, origin: string): Invite | undefined {
  try {
    let raw = input.trim();
    if (raw.length > 1024) return;
    if (raw.startsWith('https://') || raw.startsWith('http://')) {
      const url = new URL(raw);
      if (url.origin !== origin || url.pathname !== CONNECT_PATH || url.search) return;
      raw = url.hash;
    }
    const [version, host, secret, expiry, ...rest] = raw.replace(/^#/, '').split('.');
    if (version !== 'bc1' || rest.length || !/^\d{10}$/.test(expiry ?? '')) return;
    const invite = inviteSchema.parse({ host, secret, expires: Number(expiry) });
    if (invite.expires <= now() || invite.expires > now() + TTL + 60) return;
    return invite;
  } catch { return undefined; }
}

/** Compare this code on both screens before approving; never use an account key. */
export function verificationCode(invite: Invite, guest: string): string {
  const hash = bytesToHex(sha256(new TextEncoder().encode(invite.host + guest + invite.secret)));
  return hash.slice(0, 8).toUpperCase();
}

function wrap(key: Uint8Array, recipient: string, invite: Invite, signal: Signal): NostrEvent {
  const rumor = createRumor({
    kind: 14, tags: [['p', recipient]], created_at: now(),
    content: JSON.stringify({ protocol: 'buzz-connect-webrtc-v1', secret: invite.secret, expires: invite.expires, signal }),
  }, key);
  const seal = createSeal(rumor, key, recipient);
  const random = generateSecretKey();
  try {
    return finalizeEvent({
      kind: 1059, created_at: now() - Math.floor(Math.random() * 172_800),
      tags: [['p', recipient], ['expiration', String(invite.expires)]],
      content: encrypt(JSON.stringify(seal), getConversationKey(random, recipient)),
    }, random);
  } finally { random.fill(0); }
}

function unwrap(event: NostrEvent, key: Uint8Array, recipient: string, invite: Invite): { peer: string; signal: Signal } | undefined {
  try {
    if (now() >= invite.expires || event.kind !== 1059 || event.content.length > 90_000 ||
        !event.tags.some(([name, value]) => name === 'p' && value === recipient) || !verifyEvent(event)) return;
    const seal = signedEvent.parse(JSON.parse(decrypt(event.content, getConversationKey(key, event.pubkey))));
    if (seal.kind !== 13 || seal.tags.length || !verifyEvent(seal)) return;
    const rumor = eventFields.parse(JSON.parse(decrypt(seal.content, getConversationKey(key, seal.pubkey))));
    if (rumor.kind !== 14 || rumor.pubkey !== seal.pubkey || rumor.pubkey === recipient ||
        !rumor.tags.some(([name, value]) => name === 'p' && value === recipient) ||
        rumor.id !== getEventHash(rumor) || rumor.created_at < now() - TTL - 60 || rumor.created_at > now() + 60) return;
    const message = envelope.parse(JSON.parse(rumor.content));
    if (message.secret !== invite.secret || message.expires !== invite.expires) return;
    return { peer: seal.pubkey, signal: message.signal };
  } catch { return undefined; }
}

export class Signaling {
  private readonly pool = new SimplePool({ enableReconnect: true });
  private readonly key: Uint8Array;
  private readonly invite: Invite;
  private readonly pubkey: string;
  private stopSubscription?: () => void;
  private readonly abort = new AbortController();
  private stopped = false;

  constructor(key: Uint8Array, invite: Invite) {
    this.key = key;
    this.invite = invite;
    this.pubkey = getPublicKey(key);
  }

  listen(receive: (peer: string, signal: Signal) => void) {
    if (this.stopped) return;
    const subscription = this.pool.subscribeMany(RELAYS, {
      kinds: [1059], '#p': [this.pubkey], since: now() - 172_800 - 60, limit: 50,
    }, {
      onevent: (event) => {
        if (this.stopped) return;
        const message = unwrap(event, this.key, this.pubkey, this.invite);
        if (message) receive(message.peer, message.signal);
      },
      onauth: async (event) => finalizeEvent(event, this.key),
    });
    this.stopSubscription = () => subscription.close();
  }

  async send(peer: string, signal: Signal) {
    if (this.stopped || now() >= this.invite.expires) throw new Error(PAIRING_EXPIRED);
    const event = wrap(this.key, peer, this.invite, signal);
    try {
      await Promise.any(this.pool.publish(RELAYS, event, {
        maxWait: 10_000, abort: this.abort.signal,
        onauth: async (challenge) => finalizeEvent(challenge, this.key),
      }));
    } catch {
      throw new Error('Could not reach the other device. Check your internet.');
    }
  }

  close() {
    if (this.stopped) return;
    this.stopped = true;
    this.abort.abort();
    this.stopSubscription?.();
    this.pool.destroy();
    this.key.fill(0);
  }
}
