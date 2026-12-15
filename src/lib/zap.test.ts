import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { bech32, hex } from '@scure/base';
import { NPool, NSecSigner } from '@nostrify/nostrify';
import { MockRelay } from '@nostrify/nostrify/test';
import { QueryClient } from '@tanstack/react-query';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { afterEach, expect, it, vi } from 'vitest';

import { nip19 } from 'nostr-tools';
import { walletZapMessages } from '@/hooks/useWalletZapMessages';
import { readHistoryInvoice } from './wallet/bolt11';
import { chatInvoice, chatInvoiceState } from './dm/paymentRequest';
import { parseSocialZapReceipt, parseZapNotification } from './social/zapNotification';
import { isSupportLnurl, relayLeaderboard, SUPPORT_ADDRESS, SUPPORT_LNURL, SUPPORT_RECIPIENT } from './social/supporters';
import { wholeSats } from './wallet/amount';
import { paymentRequest } from './wallet/paymentRequest';
import { NwcWallet } from './wallet/nwc';
import { fetchLnurlPay, fetchZapInvoice, lnurlOf, payWithWebLN, requireLocalSparkRoute } from './zap';

vi.mock('@/lib/push/client', () => ({ PUSH_SERVER: 'https://push.nostr.buzz' }));

const published = 'https://nostr.buzz/.well-known/lnurlp/mohammed';
const live = 'https://push.nostr.buzz/.well-known/lnurlp/mohammed';
const callback = 'https://push.nostr.buzz/lnurlp/mohammed/callback';
const descriptor = () => Response.json({ tag: 'payRequest', allowsNostr: true, nostrPubkey: issuer, callback });

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['۲۱', 21], ['١٬٠٠٠', 1000], ['12,345', 12345],
  ['۱٫۵', 0], ['1.5', 0], ['1,5', 0], ['-21', 0], ['1e3', 0], ['1000000000', 0],
] as const)('reads the entire sats amount %s', (entry, expected) => {
  expect(wholeSats(entry)).toBe(expected);
});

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

it('uses only a complete Lightning address or a checksummed profile LNURL', () => {
  const code = bech32.encode('lnurl', bech32.toWords(utf8ToBytes(live)), false);
  expect(lnurlOf({ lud06: code.toUpperCase() })).toBe(live);
  expect(lnurlOf({ lud06: code.slice(0, -1) + (code.endsWith('q') ? 'p' : 'q') })).toBeUndefined();
  expect(lnurlOf({ lud16: 'alice@wallet.example@other.example' })).toBeUndefined();
  expect(lnurlOf({ lud16: 'alice@wallet.example/path' })).toBeUndefined();
});

it('uses ordinary Lightning when a provider cannot identify its zap receipt signer', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ tag: 'payRequest', callback, allowsNostr: true })));
  expect(await fetchLnurlPay(published)).toMatchObject({ callback, allowsNostr: false });
});

it('requires a direct route when sending from Spark to either endpoint for a local address', () => {
  const lightningOnly = invoice('d', 'Test payment');
  for (const url of [published, live]) expect(() => requireLocalSparkRoute(url, lightningOnly)).toThrow(/direct Spark invoice/);
  expect(() => requireLocalSparkRoute('https://example.org/.well-known/lnurlp/test', lightningOnly)).not.toThrow();
});

const payerKey = generateSecretKey();
const providerKey = generateSecretKey();
const owner = getPublicKey(generateSecretKey());
const issuer = getPublicKey(providerKey);
const payer = getPublicKey(payerKey);
const preimage = new Uint8Array(32).fill(7);
const target = 'ab'.repeat(32);
const targetTags = [['p', owner], ['e', target]];
const amountTag = ['amount', '42000'];
const proofTag = ['preimage', hex.encode(preimage)];
const comment = '[هدیه] مرسی 💛';
const timestamp = 1_700_000_000;

function request(tags = [...targetTags, amountTag]) {
  return finalizeEvent({ kind: 9734, created_at: timestamp, content: comment, tags }, payerKey);
}

// Sign a BOLT11 with an explicit payee key so the decoder also checks its signature.
function invoice(tag: 'd' | 'h', text: string, paymentPreimage = preimage, hrp = 'lnbc420n', createdAt = timestamp) {
  const words = Array.from({ length: 7 }, (_, i) => Math.floor(createdAt / 32 ** (6 - i)) % 32);
  const field = (name: string, bytes: Uint8Array) => {
    const data = bech32.toWords(bytes);
    words.push('qpzry9x8gf2tvdw0s3jn54khce6mua7l'.indexOf(name), data.length >> 5, data.length & 31, ...data);
  };
  field('p', sha256(paymentPreimage));
  field('s', new Uint8Array(32).fill(1));
  field('n', secp256k1.getPublicKey(providerKey));
  field(tag, tag === 'h' ? sha256(utf8ToBytes(text)) : utf8ToBytes(text));
  const padded = words.concat(Array<number>((8 - words.length % 8) % 8).fill(0));
  const payload = bech32.fromWords(padded).slice(0, Math.ceil(words.length * 5 / 8));
  const digest = sha256(concatBytes(utf8ToBytes(hrp), payload));
  const sig = secp256k1.sign(digest, providerKey, { format: 'recovered', prehash: false });
  return bech32.encode(hrp, [...words, ...bech32.toWords(concatBytes(sig.slice(1), sig.slice(0, 1)))], false);
}

function receipt(raw: string, bolt11: string, tags: string[][] = []) {
  return finalizeEvent({ kind: 9735, created_at: timestamp, content: '',
    tags: [...targetTags, ['description', raw], ['bolt11', bolt11], ...tags] }, providerKey);
}

it('opens a shared amount or address and rejects expired, nested and unrelated payment links', () => {
  const bolt = invoice('d', 'Lunch', preimage, 'lnbc420n', Math.floor(Date.now() / 1000));
  const share = (value: string) => 'https://nostr.buzz/pay#' + encodeURIComponent(value);
  expect(paymentRequest(share(bolt))).toEqual(paymentRequest(bolt));
  expect(paymentRequest(share('dergigi@primal.net'))).toEqual(paymentRequest('dergigi@primal.net'));
  for (const invalid of [share(invoice('d', 'Expired')), share(share(bolt)), share('javascript:foo'), share('%'),
    share(bolt).replace('nostr.buzz', 'unrelated.example')]) {
    expect(() => paymentRequest(invalid)).toThrow();
  }
});

it('links an incoming zap to its signed post even without a comment and excludes the payer identity', () => {
  const signed = finalizeEvent({ kind: 9734, created_at: timestamp, content: '', tags: [...targetTags, amountTag, ['anon']] }, payerKey);
  const raw = JSON.stringify(signed);
  const bolt = invoice('h', raw);
  const terms = readHistoryInvoice(bolt)!;
  const row = { id: 'tx', direction: 'incoming' as const, amountSats: 42, status: 'completed' as const,
    createdAt: timestamp, paymentHash: terms.paymentHash, descriptionHash: terms.descriptionHash };
  const event = receipt(raw, bolt);
  expect(walletZapMessages([row], [event], owner)).toEqual({ tx: { source: '/' + nip19.noteEncode(target), message: undefined } });
  expect(walletZapMessages([{ ...row, amountSats: 41 }], [event], owner)).toEqual({});
  expect(walletZapMessages([row], [event], payer)).toEqual({});
});

it.each([
  ['lnbc420n', 42], ['lnbc10000p', 1], ['lnbc9u', 900],
  ['lnbc', undefined], ['lnbc421n', undefined], ['lnbc1p', undefined],
  ['lnbc90071992547410n', undefined], ['lntb420n', undefined],
] as const)('reads the exact signed chat amount for %s', (prefix, sats) => {
  const content = 'lightning:' + invoice('d', 'Lunch', preimage, prefix);
  if (sats === undefined) expect(chatInvoice(content)).toBeUndefined();
  else expect(chatInvoice(content)).toMatchObject({ sats, note: 'Lunch', paymentHash: hex.encode(sha256(preimage)) });
});

it('requires proof for the exact invoice before a WebLN payment is marked paid', async () => {
  const sendPayment = vi.fn().mockResolvedValueOnce({ preimage: '00'.repeat(32) })
    .mockResolvedValueOnce({}).mockResolvedValueOnce({ preimage: hex.encode(preimage) });
  vi.stubGlobal('webln', { enable: vi.fn(), sendPayment });
  const bolt11 = invoice('d', 'Lunch');
  await expect(payWithWebLN(bolt11)).resolves.toBe('pending');
  await expect(payWithWebLN(bolt11)).resolves.toBe('pending');
  await expect(payWithWebLN(bolt11)).resolves.toBe('paid');
  expect(sendPayment).toHaveBeenCalledTimes(3);
});

it('rejects a changed amount even when the replacement BOLT11 checksum is valid', () => {
  const original = invoice('d', 'Lunch');
  const changed = bech32.encode('lnbc430n', bech32.decode(original, false).words, false);
  expect(chatInvoice('lightning:' + original)?.sats).toBe(42);
  expect(chatInvoice('lightning:' + changed)).toBeUndefined();
});

it('looks up the exact signed invoice through NWC and falls back to matching wallet history', async () => {
  const terms = chatInvoice('lightning:' + invoice('d', 'Lunch'));
  if (!terms) throw new Error('Fixture invoice did not decode');
  const record = { type: 'outgoing', amount: 42_000, payment_hash: terms.paymentHash, invoice: terms.invoice, state: 'settled' };
  const wrong = [
    { ...record, type: 'incoming' }, { ...record, amount: 42_001 },
    { ...record, payment_hash: target }, { ...record, invoice: invoice('d', 'Another invoice', new Uint8Array(32)) },
  ];
  const relay = new MockRelay();
  const url = 'wss://wallet.invalid';
  const pool = new NPool({ open: () => relay, reqRouter: filters => new Map([[url, filters]]), eventRouter: () => [url] });
  const signer = new NSecSigner(providerKey);
  await relay.event(await signer.signEvent({ kind: 13194, created_at: timestamp, content: 'lookup_invoice list_transactions',
    tags: [['encryption', 'nip44_v2']] }));
  const wallet = new NwcWallet(pool, { walletPubkey: issuer, secret: hex.encode(payerKey), relays: [url] });
  const respond = vi.fn<(method: string, params: Record<string, unknown>) => unknown>();
  vi.spyOn(pool, 'event').mockImplementation(async event => {
    const { method, params } = JSON.parse(await signer.nip44.decrypt(event.pubkey, event.content));
    const content = await signer.nip44.encrypt(event.pubkey, JSON.stringify({ result_type: method, result: respond(method, params) }));
    await relay.event(await signer.signEvent({ kind: 23195, created_at: timestamp, content, tags: [['e', event.id], ['p', event.pubkey]] }));
  });
  const lookup = () => chatInvoiceState(wallet, terms, 'outgoing', new AbortController().signal);
  try {
    respond.mockReturnValueOnce(record);
    expect(await lookup()).toBe('completed');
    expect(respond.mock.calls).toEqual([['lookup_invoice', { payment_hash: terms.paymentHash }]]);
    respond.mockClear();
    respond.mockReturnValueOnce(wrong[0]).mockReturnValueOnce({ transactions: [...wrong, { ...record, state: 'accepted' }] });
    expect(await lookup()).toBe('pending');
    expect(respond.mock.calls).toEqual([
      ['lookup_invoice', { payment_hash: terms.paymentHash }],
      ['list_transactions', expect.objectContaining({ from: terms.createdAt, unpaid: true, type: 'outgoing' })],
    ]);
    respond.mockReturnValueOnce(wrong[1]).mockReturnValueOnce({ transactions: wrong });
    expect(await lookup()).toBeUndefined();
    respond.mockReturnValueOnce({ balance: 42_000 });
    expect(await wallet.getBalance()).toBe(42);
    respond.mockReturnValueOnce({});
    await expect(wallet.getBalance()).rejects.toThrow(/balance/);
    respond.mockReturnValueOnce({ invoice: terms.invoice });
    expect(await wallet.makeInvoice(42)).toBe(terms.invoice);
    respond.mockReturnValueOnce({ invoice: terms.invoice });
    await expect(wallet.makeInvoice(43)).rejects.toThrow(/amount/);
    respond.mockReturnValueOnce({ preimage: 'ff'.repeat(32) });
    expect(await wallet.payInvoice(terms.invoice)).toMatchObject({ pending: true });
    respond.mockReturnValueOnce({ preimage: hex.encode(preimage) });
    expect(await wallet.payInvoice(terms.invoice)).toMatchObject({ pending: false, preimage: hex.encode(preimage) });
    respond.mockReturnValueOnce({ transactions: [{ ...record, state: undefined, settled_at: null }] });
    expect((await wallet.listTransactions())[0].status).toBe('pending');
    const publishCount = respond.mock.calls.length;
    const pending = wallet.getBalance();
    await wallet.close();
    await expect(pending).rejects.toThrow();
    expect(respond).toHaveBeenCalledTimes(publishCount);
  } finally { await pool.close(); }
});

it.each([
  { delay: 18_000, completes: true },
  { delay: 75_000, completes: false },
])('handles a local invoice taking $delay ms without retrying it', async ({ delay, completes }) => {
  vi.useFakeTimers();
  const timer = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  });
  try {
    const signed = request();
    const pr = invoice('h', JSON.stringify(signed), preimage, 'lnbc420n', Math.floor(Date.now() / 1000));
    const fetch = vi.fn((_url: URL, { signal }: { signal: AbortSignal }) => new Promise<Response>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      setTimeout(() => resolve(Response.json({ pr })), delay);
    }));
    vi.stubGlobal('fetch', fetch);
    const pay = { payUrl: published, callback, allowsNostr: true, minSendable: 1000, maxSendable: 100_000, commentAllowed: 0 };
    const pending = fetchZapInvoice(pay, signed, 42_000, undefined, new AbortController().signal);
    const result = completes ? expect(pending).resolves.toBe(pr) : expect(pending).rejects.toThrow(/too long to create an invoice/);
    await vi.advanceTimersByTimeAsync(delay);
    await result;
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    timer.mockRestore();
    vi.useRealTimers();
  }
});

it('pays an exact external invoice when its provider uses a shared description hash', async () => {
  const payUrl = 'https://wallet.example/.well-known/lnurlp/recipient';
  const pay = { payUrl, callback: 'https://api.wallet.example/invoice?account=recipient',
    allowsNostr: true, nostrPubkey: issuer, minSendable: 1000, maxSendable: 100_000, commentAllowed: 0 };
  const signed = request();
  const pr = invoice('h', 'Provider description', preimage, 'lnbc420n', Math.floor(Date.now() / 1000));
  const fetch = vi.fn(async (_url: URL) => Response.json({ pr }));
  vi.stubGlobal('fetch', fetch);
  await expect(fetchZapInvoice(pay, signed, 42_000)).resolves.toBe(pr);
  const params = fetch.mock.calls[0][0].searchParams;
  expect(params.get('account')).toBe('recipient');
  expect(params.get('nostr')).toBe(JSON.stringify(signed));
  expect(params.get('lnurl')).toBe(bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode(payUrl)), false));
  await expect(fetchZapInvoice(pay, signed, 43_000)).rejects.toThrow(/amount is wrong/);
  await expect(fetchZapInvoice({ ...pay, nostrPubkey: undefined }, signed, 42_000)).rejects.toThrow(/signed zap request/);
  await expect(fetchZapInvoice({ ...pay, callback }, signed, 42_000)).rejects.toThrow(/signed zap request/);
  fetch.mockResolvedValueOnce(Response.json({ pr: invoice('h', 'Provider description') }));
  await expect(fetchZapInvoice(pay, signed, 42_000)).rejects.toThrow(/expired/i);
});

it('recognizes an external provider’s signed receipt for a matching payer, target and amount', () => {
  const raw = JSON.stringify(request());
  const bolt11 = invoice('h', 'Provider description');
  const event = receipt(raw, bolt11, [['P', payer]]);
  expect(parseZapNotification(event, owner, [issuer])).toMatchObject({ actor: payer, sats: 42, targetId: target });
  expect(parseZapNotification(event, owner, [])).toBeUndefined();
  expect(parseSocialZapReceipt(event, owner, [])).toBeUndefined();
  expect(parseZapNotification(receipt(raw, bolt11), owner, [issuer])).toBeUndefined();
  expect(parseZapNotification(receipt(raw, bolt11, [['P', owner]]), owner, [issuer])).toBeUndefined();
  expect(parseZapNotification(receipt(raw, bolt11, [['P', payer], ['amount', '1000']]), owner, [issuer])).toBeUndefined();
});

it('keeps the alert contract and identifies a committed social request across issuer rotation', () => {
  const signed = request();
  const raw = JSON.stringify(signed);
  const event = receipt(raw, invoice('h', raw));
  const zap = { paymentHash: hex.encode(sha256(preimage)), actor: payer, anonymous: false, sats: 42, comment, targetId: target };
  expect(parseZapNotification(event, owner, [issuer])).toEqual(zap);
  expect(parseSocialZapReceipt(event, owner, [issuer])).toEqual({ ...zap, verified: true, requestId: signed.id });
  expect(parseSocialZapReceipt(event, owner, [])).toEqual({ ...zap, verified: false, requestId: signed.id });
  expect(parseZapNotification(event, owner, [])).toBeUndefined();
});

it.each(['', 'Legacy memo'])('requires a matching preimage for a signed plain-description invoice (%j)', memo => {
  const signed = request();
  const raw = JSON.stringify(signed);
  const bolt11 = invoice('d', memo);
  const historic = receipt(raw, bolt11, [proofTag]);
  for (const issuers of [[], [issuer]]) {
    expect(parseSocialZapReceipt(historic, owner, issuers)).toMatchObject({ verified: false, requestId: signed.id, comment });
    expect(parseSocialZapReceipt(receipt(raw, bolt11), owner, issuers)).toBeUndefined();
    expect(parseZapNotification(historic, owner, issuers)).toBeUndefined();
  }
});

it('accepts an omitted request amount when the invoice commits to that exact request', () => {
  const signed = request(targetTags);
  const raw = JSON.stringify(signed);
  const bolt11 = invoice('h', raw);
  const event = receipt(raw, bolt11);
  expect(parseSocialZapReceipt(event, owner, [])).toMatchObject({ verified: false, sats: 42, requestId: signed.id });
  expect(parseSocialZapReceipt(event, owner, [issuer])?.verified).toBe(true);
  expect(parseZapNotification(event, owner, [])).toBeUndefined();
  expect(parseZapNotification(event, owner, [issuer])?.sats).toBe(42);
  expect(parseSocialZapReceipt(receipt(raw + ' ', bolt11, [proofTag, ['P', payer]]), owner, [])).toBeUndefined();
});

it('requires both the named payer and the matching preimage for a legacy receipt without a request amount', () => {
  const signed = request(targetTags);
  const raw = JSON.stringify(signed);
  const bolt11 = invoice('d', '');
  const payerTag = ['P', payer];
  const event = receipt(raw, bolt11, [payerTag, proofTag]);
  for (const issuers of [[], [issuer]]) {
    expect(parseSocialZapReceipt(event, owner, issuers)).toMatchObject({ verified: false, sats: 42, requestId: signed.id });
    expect(parseZapNotification(event, owner, issuers)).toBeUndefined();
  }
  for (const tags of [[proofTag], [payerTag], [['P', owner], proofTag], [payerTag, ['preimage', '00'.repeat(32)]]]) {
    expect(parseSocialZapReceipt(receipt(raw, bolt11, tags), owner, [])).toBeUndefined();
  }
});

it('rejects wrong or duplicate request amounts even with a named payer and matching preimage', () => {
  for (const tags of [[...targetTags, ['amount', '41000']], [...targetTags, amountTag, amountTag]]) {
    const raw = JSON.stringify(request(tags));
    for (const bolt11 of [invoice('h', raw), invoice('d', '')]) {
      const event = receipt(raw, bolt11, [proofTag, ['P', payer]]);
      expect(parseSocialZapReceipt(event, owner, [])).toBeUndefined();
      expect(parseSocialZapReceipt(event, owner, [issuer])).toBeUndefined();
    }
  }
});

it('rejects contradictory commitments, proofs, identity and target tags even for social activity', () => {
  const raw = JSON.stringify(request());
  const bolt11 = invoice('h', raw);
  for (const event of [
    receipt(raw + ' ', bolt11, [proofTag]),
    receipt(raw, bolt11, [['preimage', '00'.repeat(32)]]),
    receipt(raw, bolt11, [proofTag, proofTag]),
    receipt(raw, bolt11, [['P', owner]]),
    receipt(raw, bolt11, [['amount', '1']]),
    receipt(raw, bolt11, [['e', target]]),
    receipt(JSON.stringify(request([['p', payer], ['e', target], amountTag])), invoice('d', ''), [proofTag]),
    receipt(JSON.stringify(request([...targetTags, amountTag, ['P', owner]])), invoice('d', ''), [proofTag]),
    receipt(JSON.stringify({ ...request(), sig: '0'.repeat(128) }), invoice('d', ''), [proofTag]),
    { ...receipt(raw, bolt11), content: 'tampered' },
  ]) {
    expect(parseSocialZapReceipt(event, owner, [])).toBeUndefined();
  }
});

it('redacts and blocks an anonymous social request before exposing its activity', () => {
  const signed = request([...targetTags, amountTag, ['anon', 'encrypted data']]);
  const event = receipt(JSON.stringify(signed), invoice('d', ''), [proofTag, ['P', payer]]);
  expect(parseSocialZapReceipt(event, owner, [])).toMatchObject({
    verified: false, requestId: signed.id, anonymous: true, actor: '', comment: '',
  });
  expect(parseSocialZapReceipt(event, owner, [], new Set([payer]))).toBeUndefined();
});

it('ranks the sum of each public payer’s verified invoices once across relays and refreshes', async () => {
  const relay = new MockRelay();
  const second = generateSecretKey();
  const client = new QueryClient();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === 'https://push.nostr.buzz/.well-known/lnurlp/nostr.buzz') {
      return Response.json({ tag: 'payRequest', callback, allowsNostr: true, nostrPubkey: issuer });
    }
    if (url === 'https://push.nostr.buzz/lnaddr/lookup?pubkey=' + SUPPORT_RECIPIENT) {
      return Response.json({ name: 'nostr.buzz', address: SUPPORT_ADDRESS });
    }
    if (url.includes('/.well-known/nostr.json?')) return Response.json({ names: {} });
    return new Response(null, { status: 404 });
  }));

  async function pay(key: Uint8Array, index: number, message = '', anon?: string[], receiptAnon?: string[]) {
    const tags = [['p', SUPPORT_RECIPIENT], amountTag];
    const raw = JSON.stringify(finalizeEvent({ kind: 9734, created_at: timestamp, content: message,
      tags: anon ? [...tags, anon] : tags }, key));
    const secret = new Uint8Array(32).fill(index);
    const bolt11 = invoice('h', raw, secret);
    const outer = [tags[0], ['description', raw], ['bolt11', bolt11]];
    if (receiptAnon) outer.push(receiptAnon);
    await relay.event(finalizeEvent({ kind: 9735, created_at: Math.floor(Date.now() / 1000) - 60 + index, content: '',
      tags: outer }, providerKey));
    return hex.encode(sha256(utf8ToBytes('nostr.buzz/supporter/v1/' + hex.encode(sha256(secret)))));
  }
  const load = () => relayLeaderboard({ relay: () => relay }, client, new AbortController().signal);
  try {
    await pay(second, 1, 'First comment');
    await pay(payerKey, 2, 'Hello');
    await pay(payerKey, 3, '  ');
    const publicAnon = await pay(second, 4, 'Public thanks', ['anon']);
    const board = await load();
    expect(board).toMatchObject({ address: SUPPORT_ADDRESS, active: true });
    expect(board.supporters).toHaveLength(3);
    expect(board.supporters[0]).toEqual({ pubkey: payer, sats: 84, message: 'Hello' });
    expect(board.supporters).toContainEqual({ pubkey: null, id: publicAnon, sats: 42, message: 'Public thanks' });
    await pay(second, 5, ' Latest comment ');
    await pay(second, 6);
    const encrypted = await pay(second, 7, 'Hidden', ['anon', 'opaque']);
    const receiptEncrypted = await pay(second, 8, 'Also hidden', ['anon'], ['anon', 'opaque']);
    const rows = (await load()).supporters;
    expect(rows).toHaveLength(5);
    expect(rows.slice(0, 2)).toEqual([{ pubkey: getPublicKey(second), sats: 126, message: 'Latest comment' },
      { pubkey: payer, sats: 84, message: 'Hello' }]);
    for (const id of [encrypted, receiptEncrypted]) expect(rows).toContainEqual({ pubkey: null, id, sats: 42 });
  } finally {
    client.clear();
  }
});

it.each([
  [Response.json({ name: 'renamed', address: 'renamed@nostr.buzz' }), false],
  [Response.json({ name: 'nostr.buzz', address: null }), false],
  [Response.json({}), undefined],
  [new Response(null, { status: 503 }), undefined],
])('uses the wallet registration to distinguish an inactive destination from an unknown status', async (registration, active) => {
  const relay = new MockRelay();
  const client = new QueryClient();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === SUPPORT_LNURL
    ? Response.json({ tag: 'payRequest', callback, allowsNostr: true, nostrPubkey: issuer })
    : registration.clone()));
  try {
    const board = await relayLeaderboard({ relay: () => relay }, client, new AbortController().signal);
    expect(board.active).toBe(active);
  } finally { client.clear(); }
});

it('recognizes the live support QR and the original payment address in Send', () => {
  const qr = bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode(SUPPORT_LNURL)), false);
  for (const value of ['LIGHTNING:' + qr.toUpperCase(), SUPPORT_ADDRESS, SUPPORT_ADDRESS.toUpperCase(), SUPPORT_LNURL + '/']) {
    const { step } = paymentRequest(value);
    expect(step.name === 'amount' && isSupportLnurl(step.lnurl)).toBe(true);
  }
  expect(isSupportLnurl(live)).toBe(false);
  expect(isSupportLnurl(SUPPORT_LNURL + '.example')).toBe(false);
});
