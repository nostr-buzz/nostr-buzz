import { sha256 } from '@noble/hashes/sha2.js';
import { NSecSigner, type NostrEvent, type NostrSigner } from '@nostrify/nostrify';
import { BlossomUploader } from '@nostrify/nostrify/uploaders';
import { base64, hex } from '@scure/base';
import { generateSecretKey, verifyEvent } from 'nostr-tools';

import { decryptFile } from '@/lib/dm/fileCrypto';
import { createLimiter, createRumor, nowSeconds, sealRumor, unwrapGiftWrap, wrapSeal } from '@/lib/dm/nip17';
import type { Rumor } from '@/lib/dm/types';
import { t } from '@/lib/i18n';
import { readBoundedBlob } from '@/lib/media/blobs';
import { sanitizeUrl } from '@/lib/sanitize';
import { signInteraction } from './signInteraction';
import { parseStory, STORY, STORY_LIFETIME, STORY_MEDIA_LIMIT, STORY_RECEIPT, storyMediaType, type StorySlide } from './stories';

type Account = { pubkey: string; signer: NostrSigner; signal?: AbortSignal };
const HEX = /^[a-f0-9]{64}$/;
const NONCE = /^[a-f0-9]{24}$/;
export const CLOSE_FRIENDS_D = 'nostr.buzz-close-friends';

export function supportsStoryPrivacy(signer?: NostrSigner): signer is NostrSigner & { nip44: NonNullable<NostrSigner['nip44']> } {
  const cipher = signer?.nip44;
  return typeof cipher?.encrypt === 'function' && typeof cipher.decrypt === 'function';
}

/** A disconnected remote signer can leave its promise pending even after logout or expiry. */
async function signerReply<T>(request: (lifetime: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(60_000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  stop.throwIfAborted();
  let cancel: () => void;
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => reject(timeout.aborted ? new Error(t('The signer did not respond.')) : stop.reason);
    stop.addEventListener('abort', cancel, { once: true });
  });
  try { return await Promise.race([request(stop), stopped]); }
  finally { stop.removeEventListener('abort', cancel!); }
}

/** A duplicated routing, target or expiration tag is ambiguous. */
function onlyTag(event: Pick<Rumor, 'tags'>, name: string): string[] | undefined {
  const matches = event.tags.filter(tag => tag[0] === name);
  return matches.length === 1 ? matches[0] : undefined;
}

function uniquePubkeys(keys: string[]): string[] {
  if (keys.some(key => !HEX.test(key))) throw new Error(t('Choose your close friends.'));
  return [...new Set(keys)];
}

export function isOwnCloseFriendsList(event: NostrEvent, owner: string): boolean {
  return event.kind === 30000 && event.pubkey === owner && onlyTag(event, 'd')?.[1] === CLOSE_FRIENDS_D && verifyEvent(event);
}

export async function readCloseFriendsList(account: Account, event: NostrEvent, signal?: AbortSignal): Promise<string[]> {
  if (!supportsStoryPrivacy(account.signer)) throw new Error(t('Your signer does not support private stories.'));
  if (!isOwnCloseFriendsList(event, account.pubkey) || event.tags.some(tag => tag[0] === 'p')) {
    throw new Error(t('Could not load your list. Choose recipients for this story only.'));
  }
  if (!event.content) return [];
  const { nip44 } = account.signer;
  const tags: unknown = JSON.parse(await signerReply(() => nip44.decrypt(account.pubkey, event.content), signal));
  if (!Array.isArray(tags) || !tags.every((tag: unknown): tag is string[] =>
    Array.isArray(tag) && tag.length >= 2 && tag.every(value => typeof value === 'string'))) {
    throw new Error(t('Could not load your list. Choose recipients for this story only.'));
  }
  return uniquePubkeys(tags.filter(tag => tag[0] === 'p').map(tag => tag[1]));
}

export async function closeFriendsList(account: Account, pubkeys: string[], createdAt: number): Promise<NostrEvent> {
  if (!supportsStoryPrivacy(account.signer)) throw new Error(t('Your signer does not support private stories.'));
  const tags = uniquePubkeys(pubkeys).filter(p => p !== account.pubkey).map(p => ['p', p]);
  const { nip44 } = account.signer;
  const content = await signerReply(() => nip44.encrypt(account.pubkey, JSON.stringify(tags)), account.signal);
  // This content goes on a public relay. Require a NIP-44 v2 payload before signing it.
  let payload: Uint8Array;
  try { payload = base64.decode(content); } catch { throw new Error(t('The signer returned an invalid encrypted list.')); }
  if (payload[0] !== 2 || payload.length < 99) throw new Error(t('The signer returned an invalid encrypted list.'));
  return signerReply(() => signInteraction(account, { kind: 30000, tags: [['d', CLOSE_FRIENDS_D]], content, created_at: createdAt }), account.signal);
}

type InboxEntry =
  | { kind: typeof STORY; slide: StorySlide; expiresAt: number }
  | { kind: typeof STORY_RECEIPT; storyId: string; author: string; viewer: string; expiresAt: number };

function privateRumor(rumor: Rumor, expiresAt: number, now: number): InboxEntry | null {
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt <= rumor.created_at ||
      expiresAt - rumor.created_at > STORY_LIFETIME || rumor.created_at > now ||
      onlyTag(rumor, 'expiration')?.[1] !== String(expiresAt)) return null;
  if (rumor.kind === STORY) {
    const marker = onlyTag(rumor, 'friends-only');
    if (marker?.length !== 2 || marker[1] !== '') return null;
    const slide = parseStory(rumor, now, 'private');
    return slide ? { kind: STORY, slide, expiresAt } : null;
  }
  if (rumor.kind !== STORY_RECEIPT || rumor.content !== '') return null;
  const storyId = onlyTag(rumor, 'e')?.[1], author = onlyTag(rumor, 'p')?.[1];
  if (!storyId || !HEX.test(storyId) || !author || !HEX.test(author) || rumor.pubkey === author) return null;
  return { kind: STORY_RECEIPT, storyId, author, viewer: rumor.pubkey, expiresAt };
}

export async function openStoryWrap(account: Account, wrap: NostrEvent, signal?: AbortSignal): Promise<InboxEntry | null> {
  const hint = onlyTag(wrap, 'k')?.[1];
  const expiration = onlyTag(wrap, 'expiration')?.[1], expiresAt = Number(expiration);
  if (wrap.kind !== 1059 || onlyTag(wrap, 'p')?.[1] !== account.pubkey || (hint !== '19' && hint !== '15750') ||
      expiration !== String(expiresAt) || !Number.isSafeInteger(expiresAt) || expiresAt <= nowSeconds() || !verifyEvent(wrap)) return null;
  const rumor = await signerReply(stop => unwrapGiftWrap(account.signer, wrap, stop), signal);
  if (String(rumor.kind) !== hint) return null;
  const entry = privateRumor(rumor, expiresAt, nowSeconds());
  return entry?.kind === STORY_RECEIPT && entry.author !== account.pubkey ? null : entry;
}

export function collectStoryInbox(entries: readonly (InboxEntry | null | undefined)[], now: number) {
  const slides = new Map<string, StorySlide>();
  const receipts = new Map<string, Set<string>>();
  let nextExpiry = Infinity;
  for (const entry of entries) {
    if (!entry || entry.expiresAt <= now) continue;
    nextExpiry = Math.min(nextExpiry, entry.expiresAt);
    if (entry.kind === STORY) {
      slides.set(entry.slide.id, entry.slide);
    } else {
      const viewers = receipts.get(entry.storyId) ?? new Set<string>();
      viewers.add(entry.viewer);
      receipts.set(entry.storyId, viewers);
    }
  }
  return { slides: [...slides.values()].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id)), receipts, nextExpiry };
}

type PublishWrap = (wrap: NostrEvent, recipient: string) => Promise<void>;
interface DeliveryCopy { expiresAt: number; sent?: boolean; wrap?: NostrEvent; pending?: Promise<void> }
const ACK_PREFIX = 'nostr-buzz:story-delivered:';

/** Remember acknowledgements across reloads without storing the rumor, ACL or media keys. */
export class StoryOutbox {
  private copies = new Map<string, DeliveryCopy>();
  private limit = createLimiter(3);
  private sweptAt = 0;

  async deliver(account: Account, rumor: Rumor, recipients: string[], expiresAt: number, publish: PublishWrap): Promise<void> {
    if (!supportsStoryPrivacy(account.signer)) throw new Error(t('Your signer does not support private stories.'));
    const now = nowSeconds();
    // Snapshot exactly the unsigned fields once, including before a queued recipient's signer prompt.
    const unsigned = createRumor({ ...rumor, tags: rumor.tags.map(tag => [...tag]) });
    if (unsigned.pubkey !== account.pubkey || unsigned.id !== rumor.id) throw new Error(t('Invalid story.'));
    const entry = privateRumor(unsigned, expiresAt, now);
    if (!entry) throw new Error(t('Invalid story.'));
    const targets = new Set(uniquePubkeys(recipients));
    if (entry.kind === STORY) targets.add(account.pubkey);
    else if (targets.size !== 1 || !targets.has(entry.author)) throw new Error(t('A view receipt can only go to the story author.'));
    this.prune(now);
    const results = await Promise.allSettled([...targets].map(recipient => {
      const id = ACK_PREFIX + hex.encode(sha256(new TextEncoder().encode(rumor.id + recipient)));
      const copy: DeliveryCopy = this.copies.get(id) ?? { expiresAt };
      this.copies.set(id, copy);
      try { if (Number(localStorage.getItem(id)) === expiresAt) copy.sent = true; } catch { /* Storage is optional. */ }
      if (copy.sent || copy.pending) return copy.pending;
      const checkExpiry = () => {
        if (nowSeconds() >= expiresAt) throw new Error(t('This story has expired.'));
      };
      copy.pending = this.limit(async () => {
        checkExpiry();
        if (!copy.wrap) {
          const seal = await signerReply(stop => sealRumor(account.signer, unsigned, recipient, stop), account.signal);
          copy.wrap = wrapSeal(seal, recipient, 1059, expiresAt, undefined, entry.kind);
        }
        checkExpiry();
        await publish(copy.wrap, recipient);
        copy.sent = true;
        copy.wrap = undefined;
        try { localStorage.setItem(id, String(expiresAt)); } catch { /* In-memory acknowledgements still apply. */ }
      }).finally(() => { copy.pending = undefined; });
      return copy.pending;
    }));
    const failure = results.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  }

  private prune(now: number) {
    if (now < this.sweptAt + 3600) return;
    this.sweptAt = now;
    for (const [id, copy] of this.copies) if (copy.expiresAt <= now) this.copies.delete(id);
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key?.startsWith(ACK_PREFIX) && Number(localStorage.getItem(key)) <= now) localStorage.removeItem(key);
      }
    } catch { /* Storage can be unavailable in private browsing. */ }
  }
}

function secureMediaUrl(value: string): string | undefined {
  const safe = sanitizeUrl(value);
  if (!safe) return;
  const url = new URL(safe);
  if (!url.username && !url.password) return url.href;
}

/** The caller passes the binary File returned by encryptFile. Blossom authorization uses a fresh identity per upload. */
export async function uploadPrivateStoryFile(encrypted: File, servers: string[], signal?: AbortSignal) {
  if (encrypted.type !== 'application/octet-stream' || !/^[0-9a-f]{64}\.bin$/.test(encrypted.name) ||
      encrypted.size <= 16 || encrypted.size > STORY_MEDIA_LIMIT + 16) throw new Error(t('Expected an encrypted story file.'));
  const secure = servers.map(secureMediaUrl).filter(url => url !== undefined);
  if (!secure.length) throw new Error(t('No secure Blossom servers configured.'));
  const uploader = new BlossomUploader({
    servers: secure, signer: new NSecSigner(generateSecretKey()), scopeToServer: true,
    fetch: (url, init) => fetch(url, { ...init, credentials: 'omit', referrerPolicy: 'no-referrer' }),
  });
  const timeout = AbortSignal.timeout(5 * 60_000);
  return uploader.upload(encrypted, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
}

export async function downloadPrivateStoryMedia(media: NonNullable<StorySlide['media']>, signal: AbortSignal): Promise<Blob> {
  const url = secureMediaUrl(media.url);
  if (!url || storyMediaType(media.mime) !== media.type ||
      !media.key || !HEX.test(media.key) || !media.nonce || !NONCE.test(media.nonce)) throw new Error(t('Invalid file details.'));
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
  if (!response.ok) throw new Error(t('Could not load it.'));
  const cipher = await readBoundedBlob(response, STORY_MEDIA_LIMIT + 16, 'application/octet-stream');
  const plain = await decryptFile(await cipher.arrayBuffer(), media.key, media.nonce);
  signal.throwIfAborted();
  return new Blob([plain], { type: media.mime });
}
