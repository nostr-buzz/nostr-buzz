import { afterEach, expect, it, vi } from 'vitest';

import { fetchLnurlPay } from './zap';

vi.mock('@/lib/push/client', () => ({ PUSH_SERVER: 'https://push.nostr.buzz' }));

const published = 'https://nostr.buzz/.well-known/lnurlp/mohammed';
const live = 'https://push.nostr.buzz/.well-known/lnurlp/mohammed';
const callback = 'https://push.nostr.buzz/lnurlp/mohammed/callback';
const descriptor = () => Response.json({ tag: 'payRequest', allowsNostr: true, callback });

afterEach(() => vi.unstubAllGlobals());

it('resolves a newly linked address before its public file is published', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 })).mockResolvedValueOnce(descriptor());
  vi.stubGlobal('fetch', fetch);
  const signal = new AbortController().signal;
  expect(await fetchLnurlPay(published, signal)).toMatchObject({ allowsNostr: true, callback });
  expect(fetch.mock.calls).toEqual([[published, { signal }], [live, { signal }]]);
});

it('uses the published descriptor when it is already available', async () => {
  const fetch = vi.fn().mockResolvedValue(descriptor());
  vi.stubGlobal('fetch', fetch);
  expect(await fetchLnurlPay(published)).toMatchObject({ callback });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([
  'https://nostr.buzz.example.org/.well-known/lnurlp/mohammed',
  'https://nostr.buzz/pay/mohammed',
  'https://nostr.buzz/.well-known/lnurlp/mohammed?token=private',
])('keeps other LNURL requests at their original endpoint: %s', async (url) => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  await expect(fetchLnurlPay(url)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
});
