import { webcrypto } from 'node:crypto';
import { NPool, NSecSigner, type NostrEvent, type NostrSigner } from '@nostrify/nostrify';
import { MockRelay } from '@nostrify/nostrify/test';
import { NostrContext } from '@nostrify/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools';
import { createElement, type PropsWithChildren } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AppContext } from '@/contexts/AppContext';
import { useCloseFriends, useDeliverStoryRumor, usePrivateStoryMedia, useStoryInbox, useUploadPrivateStoryFile } from '@/hooks/useStoryPrivacy';
import { encryptFile } from '@/lib/dm/fileCrypto';
import { createRumor, isStoryGiftWrap, nowSeconds, sealRumor, unwrapGiftWrap, wrapSeal } from '@/lib/dm/nip17';
import { parseStory, STORY, STORY_MEDIA_LIMIT, STORY_RECEIPT, storyTemplate } from './stories';
import {
  closeFriendsList, collectStoryInbox, downloadPrivateStoryMedia, openStoryWrap, readCloseFriendsList, StoryOutbox,
  uploadPrivateStoryFile,
} from './storyPrivacy';

function account() {
  const secret = generateSecretKey();
  return { pubkey: getPublicKey(secret), signer: new NSecSigner(secret) };
}
const author = account(), alice = account(), bob = account();
let activeUser: { pubkey: string; signer: NostrSigner } | undefined;
vi.mock('@/hooks/useCurrentUser', () => ({ useCurrentUser: () => ({ user: activeUser }) }));

const home = 'wss://outbox.test/', blossom = 'https://blossom.test/';
function network() {
  const mockRelays = new Map<string, MockRelay>();
  const relay = (url: string) => {
    const result = mockRelays.get(url) ?? new MockRelay();
    mockRelays.set(url, result);
    return result;
  };
  const pool = new NPool({ open: relay, reqRouter: filters => new Map([[home, filters]]), eventRouter: () => [home] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const config = { theme: 'light' as const, relayMetadata: { relays: [{ url: home, read: true, write: true }], updatedAt: 0 },
    blossomServerMetadata: { servers: [blossom], updatedAt: 0 }, useAppBlossomServers: false };
  const wrapper = ({ children }: PropsWithChildren) => createElement(AppContext.Provider, { value: { config, resolvedTheme: config.theme, updateConfig: () => {} } },
    createElement(NostrContext.Provider, { value: { nostr: pool } }, createElement(QueryClientProvider, { client }, children)));
  return { wrapper, relay, client };
}
const now = nowSeconds();
const expiresAt = now + 3600;
const story = createRumor({
  pubkey: author.pubkey, kind: STORY, created_at: now, content: 'close friends only',
  tags: [['friends-only', ''], ['text', 'close friends only'], ['expiration', String(expiresAt)]],
});
const receipt = createRumor({
  pubkey: alice.pubkey, kind: STORY_RECEIPT, created_at: now, content: '',
  tags: [['e', story.id], ['p', author.pubkey], ['expiration', String(expiresAt)]],
});
async function envelope(rumor = story, recipient = alice.pubkey, hint: 19 | 15750 = 19, expiry = expiresAt) {
  const signer = rumor.pubkey === author.pubkey ? author.signer : alice.signer;
  return wrapSeal(await sealRumor(signer, rumor, recipient), recipient, 1059, expiry, undefined, hint);
}

beforeEach(() => {
  localStorage.clear();
  activeUser = author;
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('seals the same story independently for each friend and its author', async () => {
  const wraps = new Map<string, NostrEvent>();
  await new StoryOutbox().deliver(author, story, [alice.pubkey, bob.pubkey, alice.pubkey], expiresAt, async (wrap, to) => {
    wraps.set(to, wrap);
  });
  expect(wraps.size).toBe(3);
  expect(new Set([...wraps.values()].map(w => w.pubkey)).size).toBe(3);
  for (const recipient of [author, alice, bob]) {
    const wrap = wraps.get(recipient.pubkey)!;
    expect(wrap.kind).toBe(1059);
    expect(wrap.tags).toEqual([['p', recipient.pubkey], ['k', '19'], ['expiration', String(expiresAt)]]);
    expect(verifyEvent(wrap)).toBe(true);
    expect(isStoryGiftWrap(wrap)).toBe(true);
    expect(wrap.pubkey).not.toBe(author.pubkey);
    expect(await unwrapGiftWrap(recipient.signer, wrap)).toEqual(story);
  }
  const wrap = wraps.get(alice.pubkey)!;
  expect(JSON.stringify(wrap)).not.toContain(author.pubkey);
  expect(JSON.stringify(wrap)).not.toContain(story.id);
  expect(JSON.stringify(wrap)).not.toContain('friends-only');
  await expect(unwrapGiftWrap(bob.signer, wrap)).rejects.toThrow();
  const opened = await openStoryWrap(alice, wrap);
  expect(collectStoryInbox([opened, opened], now).slides.map(s => s.id)).toEqual([story.id]);
  expect(collectStoryInbox([opened], expiresAt).slides).toEqual([]);
});

it('joins concurrent sends, skips acknowledged copies and retries the same unacknowledged envelope', async () => {
  const outbox = new StoryOutbox();
  const delivered: { id: string; to: string }[] = [];
  let fail = true;
  const publish = async (wrap: NostrEvent, to: string) => {
    delivered.push({ id: wrap.id, to });
    if (to === bob.pubkey && fail) throw new Error('no acknowledgement');
  };
  const send = () => outbox.deliver(author, story, [alice.pubkey, bob.pubkey], expiresAt, publish);
  expect((await Promise.allSettled([send(), send()])).map(r => r.status)).toEqual(['rejected', 'rejected']);
  fail = false;
  await send();
  expect(delivered.filter(d => d.to === alice.pubkey)).toHaveLength(1);
  expect(delivered.filter(d => d.to === author.pubkey)).toHaveLength(1);
  const bobs = delivered.filter(d => d.to === bob.pubkey);
  expect(bobs).toHaveLength(2);
  expect(bobs[0].id).toBe(bobs[1].id);
  await new StoryOutbox().deliver(author, story, [alice.pubkey, bob.pubkey], expiresAt, publish);
  expect(delivered).toHaveLength(4);
});

it('sends a receipt only to the story author and counts each authenticated viewer once', async () => {
  const outbox = new StoryOutbox();
  const publish = vi.fn(async (_wrap: NostrEvent, _to: string) => {});
  await expect(outbox.deliver(alice, receipt, [author.pubkey, bob.pubkey], expiresAt, publish)).rejects.toThrow();
  expect(publish).not.toHaveBeenCalled();
  await outbox.deliver(alice, receipt, [author.pubkey], expiresAt, publish);
  expect(publish).toHaveBeenCalledTimes(1);
  const [[wrap, to]] = publish.mock.calls;
  expect(to).toBe(author.pubkey);
  expect(wrap.tags).toEqual([['p', to], ['k', '15750'], ['expiration', String(expiresAt)]]);
  const opened = await openStoryWrap(author, wrap);
  const replay = await openStoryWrap(author, await envelope(receipt, to, 15750));
  expect(collectStoryInbox([opened, replay], now).receipts).toEqual(new Map([[story.id, new Set([alice.pubkey])]]));
  expect(collectStoryInbox([opened], expiresAt).receipts.size).toBe(0);
  expect(await openStoryWrap(bob, wrap)).toBeNull();
});

it('rejects expired, mistagged or misaddressed stories and receipts', async () => {
  expect(await openStoryWrap(alice, await envelope(story, alice.pubkey, 15750))).toBeNull();
  expect(await openStoryWrap(alice, await envelope(story, alice.pubkey, 19, now))).toBeNull();
  expect(await openStoryWrap(author, await envelope(receipt, author.pubkey, 15750, expiresAt + 1))).toBeNull();
  expect(await openStoryWrap(bob, await envelope(receipt, bob.pubkey, 15750))).toBeNull();
  for (const tags of [
    receipt.tags.filter(([tag]) => tag !== 'expiration'),
    [...receipt.tags, ['p', bob.pubkey]], [...receipt.tags, ['e', story.id]],
    receipt.tags.map(tag => tag[0] === 'e' ? ['e', 'invalid'] : tag),
  ]) {
    expect(await openStoryWrap(author, await envelope(createRumor({ ...receipt, tags }), author.pubkey, 15750))).toBeNull();
  }
  const unmarked = createRumor({ ...story, tags: story.tags.filter(([tag]) => tag !== 'friends-only') });
  expect(await openStoryWrap(alice, await envelope(unmarked))).toBeNull();
  const publish = vi.fn();
  await expect(new StoryOutbox().deliver(author, unmarked, [alice.pubkey], expiresAt, publish)).rejects.toThrow();
  await expect(new StoryOutbox().deliver(bob, story, [alice.pubkey], expiresAt, publish)).rejects.toThrow();
  await expect(new StoryOutbox().deliver(author, { ...story, content: 'changed' }, [alice.pubkey], expiresAt, publish)).rejects.toThrow();
  expect(publish).not.toHaveBeenCalled();
});

it('keeps the follow set private, verifies its owner, and reports unreadable ciphertext', async () => {
  const event = await closeFriendsList(author, [alice.pubkey, bob.pubkey, alice.pubkey], now);
  expect(event.kind).toBe(30000);
  expect(event.tags).toEqual([['d', 'nostr.buzz-close-friends']]);
  expect(JSON.stringify(event)).not.toContain(alice.pubkey);
  expect(await readCloseFriendsList(author, event)).toEqual([alice.pubkey, bob.pubkey]);
  await expect(readCloseFriendsList(alice, event)).rejects.toThrow();
  const malformed = await author.signer.signEvent({ ...event, content: await author.signer.nip44.encrypt(author.pubkey, '{}') });
  await expect(readCloseFriendsList(author, malformed)).rejects.toThrow();
});

it('checks the seal signature and binds a receipt to its actual signer', async () => {
  const falseViewer = createRumor({ ...receipt, pubkey: bob.pubkey });
  const seal = await alice.signer.signEvent({ kind: 13, created_at: now, tags: [],
    content: await alice.signer.nip44.encrypt(author.pubkey, JSON.stringify(falseViewer)) });
  await expect(openStoryWrap(author, wrapSeal(seal, author.pubkey, 1059, expiresAt, undefined, 15750))).rejects.toThrow(/author/);
  const badSeal = { ...seal, sig: '0'.repeat(128) };
  await expect(openStoryWrap(author, wrapSeal(badSeal, author.pubkey, 1059, expiresAt, undefined, 15750))).rejects.toThrow(/signature/);
  const ordinary = wrapSeal(seal, author.pubkey);
  expect(ordinary.tags).toEqual([['p', author.pubkey]]);
  expect(isStoryGiftWrap(ordinary)).toBe(false);
});

it('does not request a second decryption after the account has left the inbox', async () => {
  const wrap = await envelope(), stop = new AbortController();
  const seal = await alice.signer.nip44.decrypt(wrap.pubkey, wrap.content);
  const first = Promise.withResolvers<string>();
  const decrypt = vi.spyOn(alice.signer.nip44, 'decrypt').mockImplementationOnce(() => first.promise);
  const pending = openStoryWrap(alice, wrap, stop.signal);
  stop.abort();
  first.resolve(seal);
  await expect(pending).rejects.toThrow();
  expect(decrypt).toHaveBeenCalledTimes(1);
});

it('uploads only ciphertext with one-use Blossom authorization and decrypts verified bytes locally', async () => {
  const original = new File(['only my friends can see this'], 'private-photo.png', { type: 'image/png' });
  const file = await encryptFile(original);
  const url = blossom + file.x;
  const descriptor = { url, sha256: file.x, size: file.size, type: 'application/octet-stream' };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(descriptor));
  vi.stubGlobal('fetch', fetcher);
  await expect(uploadPrivateStoryFile(original, [blossom])).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  const tags = await uploadPrivateStoryFile(file.encrypted, [blossom]);
  expect(tags).toContainEqual(['url', url]);
  await uploadPrivateStoryFile(file.encrypted, [blossom]);
  const uploaders = new Set<string>();
  for (const [endpoint, opts] of fetcher.mock.calls) {
    expect(String(endpoint)).toBe(blossom + 'upload');
    expect(opts).toMatchObject({ method: 'PUT', body: file.encrypted, credentials: 'omit', referrerPolicy: 'no-referrer' });
    expect(await file.encrypted.text()).not.toContain(await original.text());
    const headers = new Headers(opts?.headers);
    expect(headers.get('content-type')).toBe('application/octet-stream');
    const token = headers.get('authorization')!.slice('Nostr '.length);
    const auth = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as NostrEvent;
    expect(verifyEvent(auth)).toBe(true);
    expect(auth.kind).toBe(24242);
    expect(auth.content).toBe('Upload ' + file.x + '.bin');
    expect(auth.pubkey).not.toBe(author.pubkey);
    for (const secret of [original.name, file.key, file.nonce, story.id, bob.pubkey]) expect(JSON.stringify(auth)).not.toContain(secret);
    uploaders.add(auth.pubkey);
  }
  expect(uploaders.size).toBe(2);

  const draft = { text: 'Private photo', file: original, recipients: [alice.pubkey], hours: 1 };
  const rumor = createRumor({ ...storyTemplate(draft, now, tags, file), pubkey: author.pubkey });
  const wrap = await envelope(rumor);
  for (const secret of [url, file.key, file.nonce, 'image/png', author.pubkey, draft.text]) {
    expect(JSON.stringify(wrap)).not.toContain(secret);
  }
  const [slide] = collectStoryInbox([await openStoryWrap(alice, wrap)], now).slides;
  expect(slide?.media).toEqual({ url, type: 'image', mime: 'image/png', key: file.key, nonce: file.nonce });
  const media = slide.media!;
  const signal = new AbortController().signal;
  fetcher.mockImplementation(async () => new Response(await file.encrypted.arrayBuffer()));
  const display = await downloadPrivateStoryMedia(media, signal);
  expect(display.type).toBe(original.type);
  expect(await display.text()).toBe(await original.text());
  expect(fetcher).toHaveBeenLastCalledWith(url, expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }));
  await expect(downloadPrivateStoryMedia({ ...media, key: '0'.repeat(64) }, signal)).rejects.toThrow();
  fetcher.mockClear();
  for (const invalid of [{ url: 'http://wrong.test/' }, { mime: 'image/svg+xml' }, { key: undefined }, { nonce: 'ab' }]) {
    await expect(downloadPrivateStoryMedia({ ...media, ...invalid }, signal)).rejects.toThrow();
  }
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValue(new Response('', { headers: { 'content-length': String(STORY_MEDIA_LIMIT + 17) } }));
  await expect(downloadPrivateStoryMedia(media, signal)).rejects.toThrow();
});

it('reports media failure, retries and revokes the displayed blob when the viewer leaves', async () => {
  const file = await encryptFile(new File(['video bytes'], 'clip.mp4', { type: 'video/mp4' }));
  const media = { url: blossom + file.x, type: 'video' as const, mime: file.mimeType, key: file.key, nonce: file.nonce };
  const slide = { ...parseStory(story, now, 'private')!, media };
  const fetcher = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(async () => new Response(await file.encrypted.arrayBuffer()));
  const create = vi.fn(() => 'blob:local-story'), revoke = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke; });
  const view = renderHook(() => usePrivateStoryMedia(slide));
  await waitFor(() => expect(view.result.current.error).toBeTruthy());
  expect(view.result.current.src).toBeUndefined();
  act(() => view.result.current.retry());
  await waitFor(() => expect(view.result.current.src).toBe('blob:local-story'));
  expect(view.result.current.error).toBeUndefined();
  view.unmount();
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:local-story');
});

it('defers friend-list reads, cancels pending decryption and keeps a confirmed cache per login', async () => {
  const app = network();
  const relay = app.relay(home);
  await relay.event(await closeFriendsList(author, [alice.pubkey], now));
  await relay.event(await closeFriendsList(bob, [author.pubkey], now));
  const req = vi.spyOn(relay, 'req');
  const first = Promise.withResolvers<string>();
  const decrypt = vi.spyOn(author.signer.nip44, 'decrypt').mockImplementationOnce(() => first.promise);
  const view = renderHook(({ enabled }) => useCloseFriends(enabled), { wrapper: app.wrapper, initialProps: { enabled: false } });
  expect(view.result.current).toMatchObject({ supported: true, isLoading: false, friends: [] });
  expect(req).not.toHaveBeenCalled();
  view.rerender({ enabled: true });
  await waitFor(() => expect(decrypt).toHaveBeenCalledTimes(1));
  expect(req.mock.calls[0][0]).toEqual([{ kinds: [30000], authors: [author.pubkey], '#d': ['nostr.buzz-close-friends'], limit: 1 }]);
  view.rerender({ enabled: false });
  expect(req.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await act(async () => first.resolve(JSON.stringify([['p', bob.pubkey]])));
  expect(view.result.current.friends).toEqual([]);
  view.rerender({ enabled: true });
  await waitFor(() => expect(view.result.current.friends).toEqual([alice.pubkey]));
  view.rerender({ enabled: false });
  view.rerender({ enabled: true });
  expect(view.result.current.friends).toEqual([alice.pubkey]);
  expect(decrypt).toHaveBeenCalledTimes(2);
  const oldSave = view.result.current.saveFriends;
  activeUser = bob;
  view.rerender({ enabled: true });
  expect(view.result.current.friends).toEqual([]);
  await waitFor(() => expect(view.result.current.friends).toEqual([author.pubkey]));
  await expect(oldSave([])).rejects.toThrow(/account changed/);
  await act(() => view.result.current.saveFriends([alice.pubkey, alice.pubkey]));
  await waitFor(() => expect(view.result.current.friends).toEqual([alice.pubkey]));
  const [updated] = await relay.query([{ kinds: [30000], authors: [bob.pubkey] }]);
  expect(await readCloseFriendsList(bob, updated)).toEqual([alice.pubkey]);
});

it('preserves the prior list if relay discovery or private-list decryption fails', async () => {
  const app = network();
  const relay = app.relay(home);
  const old = await closeFriendsList(author, [alice.pubkey], now);
  await relay.event(old);
  const view = renderHook(() => useCloseFriends(), { wrapper: app.wrapper });
  await waitFor(() => expect(view.result.current.friends).toEqual([alice.pubkey]));
  const publish = vi.spyOn(relay, 'event');
  const read = vi.spyOn(relay, 'query').mockRejectedValue(new Error('relay unavailable'));
  await act(async () => { await expect(view.result.current.saveFriends([])).rejects.toThrow(); });
  expect(publish).not.toHaveBeenCalled();
  expect(view.result.current.friends).toEqual([alice.pubkey]);
  read.mockRestore();
  await relay.event(await author.signer.signEvent({ kind: old.kind, tags: old.tags, content: 'unreadable', created_at: now + 1 }));
  publish.mockClear();
  await act(async () => { await expect(view.result.current.saveFriends([])).rejects.toThrow(); });
  expect(publish).not.toHaveBeenCalled();
});

it('reads and delivers through each account’s inbox and drops the previous account’s decrypted results', async () => {
  const app = network(), authorInbox = 'wss://author-inbox.test/', aliceInbox = 'wss://alice-inbox.test/';
  for (const [person, inbox] of [[author, authorInbox], [alice, aliceInbox]] as const) {
    await app.relay(home).event(await person.signer.signEvent({ kind: 10050, created_at: now, content: '', tags: [['relay', inbox]] }));
  }
  const view = renderHook(() => ({ deliver: useDeliverStoryRumor(), ...useStoryInbox() }), { wrapper: app.wrapper });
  await act(() => view.result.current.deliver(story, [alice.pubkey], expiresAt));
  await waitFor(() => expect(view.result.current.slides.map(s => s.id)).toEqual([story.id]));
  expect((await app.relay(aliceInbox).query([{ kinds: [1059] }])).map(w => w.tags[0])).toEqual([['p', alice.pubkey]]);
  expect(await app.relay(home).query([{ kinds: [19, 15750, 1059] }])).toEqual([]);
  activeUser = bob;
  view.rerender();
  expect(view.result.current.slides).toEqual([]);
  expect(view.result.current.receipts.size).toBe(0);
  activeUser = alice;
  view.rerender();
  await waitFor(() => expect(view.result.current.slides.map(s => s.id)).toEqual([story.id]));
  expect(await app.relay(authorInbox).query([{ '#k': ['15750'] }])).toEqual([]);
  await act(() => view.result.current.deliver(receipt, [author.pubkey], expiresAt));
  expect(await app.relay(aliceInbox).query([{ '#k': ['15750'] }])).toEqual([]);
  activeUser = author;
  view.rerender();
  await waitFor(() => expect(view.result.current.receipts.get(story.id)).toEqual(new Set([alice.pubkey])));
});

it('stops pending signer approvals on account switch and disables private actions without NIP-44', async () => {
  const app = network(), pending = Promise.withResolvers<string>(), authorOutbox = vi.spyOn(app.relay(home), 'event');
  const encrypt = vi.spyOn(author.signer.nip44, 'encrypt').mockImplementation(() => pending.promise);
  const sign = vi.spyOn(author.signer, 'signEvent');
  const view = renderHook(() => ({ deliver: useDeliverStoryRumor(), ...useCloseFriends() }), { wrapper: app.wrapper });
  await waitFor(() => expect(view.result.current.isLoading).toBe(false));
  const unsigned = createRumor({ ...story, content: 'awaiting approval' });
  const send = view.result.current.deliver(unsigned, [alice.pubkey], expiresAt);
  const save = view.result.current.saveFriends([bob.pubkey]);
  const settled = Promise.allSettled([send, save]);
  await waitFor(() => expect(encrypt).toHaveBeenCalledTimes(3));
  activeUser = { pubkey: bob.pubkey, signer: { getPublicKey: bob.signer.getPublicKey.bind(bob.signer), signEvent: bob.signer.signEvent.bind(bob.signer) } };
  view.rerender();
  expect((await settled).map(r => r.status)).toEqual(['rejected', 'rejected']);
  pending.resolve('late approval');
  expect(view.result.current).toMatchObject({ supported: false, isLoading: false, friends: [] });
  await expect(view.result.current.deliver(story, [alice.pubkey], expiresAt)).rejects.toThrow(/signer/);
  expect(authorOutbox).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});

it('attempts private upload immediately while offline and leaves the mutation retryable', async () => {
  const app = network();
  const file = await encryptFile(new File(['photo'], 'photo.png', { type: 'image/png' }));
  const fetcher = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('offline')).mockImplementation(async () =>
    Response.json({ url: blossom + file.x, sha256: file.x, size: file.size }));
  vi.stubGlobal('fetch', fetcher);
  const view = renderHook(() => useUploadPrivateStoryFile(), { wrapper: app.wrapper });
  onlineManager.setOnline(false);
  await act(async () => { await expect(view.result.current.mutateAsync(file.encrypted)).rejects.toThrow(); });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(view.result.current.isPaused).toBe(false);
  onlineManager.setOnline(true);
  await act(async () => { expect(await view.result.current.mutateAsync(file.encrypted)).toContainEqual(['url', blossom + file.x]); });
});
