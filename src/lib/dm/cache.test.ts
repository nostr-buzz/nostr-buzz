import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { nip19 } from 'nostr-tools';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatPaymentCard } from '@/components/chat/ChatPaymentCard';
import { RequestPaymentDialog } from '@/components/chat/RequestPaymentDialog';
import { loadDraft, privateReplyDraftId, saveDraft, setSocialReplyDraft } from '@/lib/drafts';
import type { LightningHistoryRecord, WalletBackend, WalletPaymentResult, WalletTx } from '@/lib/wallet/types';
import { OUTBOX_PREFIX, restoreCached } from './cache';
import { sharedGallery } from './gallery';
import { chatInvoice, chatInvoiceState, hasChatReceipt } from './paymentRequest';
import { readEnvelope } from './readCursor';
import { DM_KIND, type ChatMessage, type Conversation } from './types';

const me = 'a'.repeat(64);
const peer = 'b'.repeat(64);
const NOW = 1_800_000_000;

const message = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id, pubkey: me, kind: DM_KIND.chat, created_at: NOW - 60, content: 'hello', tags: [['p', peer]],
  protocol: 'nip17', conversationId: peer, ...extra,
} as ChatMessage);

it('acknowledges only the delivery ID of a recent incoming message across installations', () => {
  const rumor = 'c'.repeat(64);
  const wrap = 'd'.repeat(64);
  const incoming = message(rumor, { pubkey: peer, envelopeId: wrap });
  expect(readEnvelope(incoming, me, NOW)).toBe(wrap);
  expect(readEnvelope({ ...incoming, envelopeId: undefined }, me, NOW)).toBeUndefined();
  expect(readEnvelope({ ...incoming, protocol: 'nip04', kind: DM_KIND.legacy, envelopeId: undefined }, me, NOW)).toBe(rumor);
  for (const kind of [DM_KIND.call, DM_KIND.reaction, DM_KIND.read]) {
    expect(readEnvelope({ ...incoming, kind }, me, NOW)).toBeUndefined();
  }
  expect(readEnvelope(incoming, peer, NOW)).toBeUndefined();
  expect(readEnvelope(incoming, me, NOW + 4 * 86400)).toBeUndefined();
});

it('brings a text that never went out back as not delivered, so it is retried', () => {
  const unsent = message('1'.repeat(64));
  const { messages, sent } = restoreCached([{ eventId: OUTBOX_PREFIX + unsent.id, message: unsent }], NOW);
  expect(messages).toHaveLength(1);
  expect(messages[0].status).toBe('failed');
  expect(messages[0].envelopeId).toBeUndefined();
  expect(sent).toEqual([]);
});

it('indexes the public post once across native and web links, keeping its original DM as the jump target', () => {
  const note = nip19.neventEncode({ id: 'c'.repeat(64), author: peer, kind: 1 });
  const article = nip19.naddrEncode({ kind: 30023, pubkey: me, identifier: 'مقاله' });
  const old = message('1'.repeat(64), { protocol: 'nip04', kind: DM_KIND.legacy,
    content: 'Reply\nnostr:' + note + ' https://nostr.buzz/' + note + ' https://example.org/index' });
  const next = message('2'.repeat(64), { content: 'nostr:' + article + ' `nostr:' + note + '`' });
  const expired = message('3'.repeat(64), { content: 'nostr:' + note, tags: [['expiration', String(NOW - 1)]] });
  const rows = sharedGallery([old, next, expired], NOW);
  expect(rows.posts.map(item => [item.kind, item.messageId])).toEqual([['article', next.id], ['post', old.id]]);
  expect(rows.links.map(item => item.messageId)).toEqual([old.id]);
});

it('keeps ciphertext URLs and decryption material out of the gallery rows', () => {
  const key = 'ac'.repeat(32);
  const file = message('4'.repeat(64), { kind: DM_KIND.file, content: 'https://files.example.org/opaque-ciphertext',
    tags: [['file-type', 'image/png'], ['decryption-key', key], ['decryption-nonce', '01'.repeat(12)]] });
  const gallery = sharedGallery([file], NOW);
  expect(gallery.media).toHaveLength(1);
  expect(gallery.media[0]).toMatchObject({ kind: 'image', messageId: file.id });
  expect(gallery.links).toHaveLength(0);
  expect(JSON.stringify(gallery)).not.toContain(key);
  expect(JSON.stringify(gallery)).not.toContain(file.content);
});

it('clearing or replacing a private reply preserves the ordinary draft and other accounts’ replies', () => {
  const other = 'd'.repeat(64);
  const source = 'nostr:' + nip19.neventEncode({ id: 'c'.repeat(64), author: peer, kind: 1 });
  const mine = privateReplyDraftId(me, peer);
  const theirs = privateReplyDraftId(other, peer);
  saveDraft(peer, 'ordinary draft');
  setSocialReplyDraft(me, peer, source);
  setSocialReplyDraft(other, peer, source);
  saveDraft(mine, 'my private comment');
  saveDraft(theirs, 'a different private comment');
  setSocialReplyDraft(me, peer, source);
  expect(loadDraft(mine)).toBe('my private comment');
  setSocialReplyDraft(me, peer, 'nostr:' + nip19.naddrEncode({ pubkey: peer, kind: 30023, identifier: 'article' }));
  expect(loadDraft(mine)).toBe('');
  saveDraft(mine, 'new comment');
  setSocialReplyDraft(me, peer, '');
  expect(loadDraft(mine)).toBe('');
  expect(loadDraft(theirs)).toBe('a different private comment');
  expect(loadDraft(peer)).toBe('ordinary draft');
  setSocialReplyDraft(other, peer, '');
  saveDraft(peer, '');
});

it('shows a delivered text once and reports its outbox leftover for removal', () => {
  const text = message('2'.repeat(64));
  const wrapId = 'f'.repeat(64);
  const { messages, sent } = restoreCached([
    { eventId: OUTBOX_PREFIX + text.id, message: text },
    { eventId: wrapId, message: text },
  ], NOW);
  expect(messages).toHaveLength(1);
  expect(messages[0].status).toBeUndefined();
  expect(messages[0].envelopeId).toBe(wrapId);
  expect(sent).toEqual([OUTBOX_PREFIX + text.id]);
});

it('does not bring back a disappearing message that expired while the app was closed', () => {
  const gone = message('3'.repeat(64), { tags: [['p', peer], ['expiration', String(NOW - 1)]] });
  const kept = message('4'.repeat(64), { tags: [['p', peer], ['expiration', String(NOW + 600)]] });
  const { messages, sent } = restoreCached([
    { eventId: OUTBOX_PREFIX + gone.id, message: gone },
    { eventId: 'e'.repeat(64), message: kept },
  ], NOW);
  expect(messages.map(item => item.id)).toEqual([kept.id]);
  expect(sent).toEqual([]);
});

// Offline 42-sat BOLT11 signed at NOW, with an explicit payee and a one-hour expiry.
const invoice = 'lnbc420n1p45n5sqpp5fwcxlrjw8fm3t5sp64eap2jzxa3w2hdt6cdzcq3837jke3kjjnsqsp5qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqsnp4qfx5kmx3xcgr9j5m62htnkgq4fx5tk02mq9vjs3nwnz9rfe9f5rkvdqgf36kucmg5yu7jxwklrewt4jfmjtav32mqlr3eskzll6u7fenhfvzc78snrzndnz3q3ep8guzwlucd72hrg8vjurnfxyuvc3c0eyw2jm3sgcchzgqt9dm5a';
const paymentHash = '4bb06f8e4e3a7715d201d573d0aa423762e55dabd61a2c02278fa56cc6d294e0';
const preimage = '07'.repeat(32);
const request = message('1'.repeat(64), { pubkey: peer, tags: [['p', me]], content: 'lightning:' + invoice });

function readTerms(content = request.content) {
  const terms = chatInvoice(content);
  if (!terms) throw new Error('Fixture invoice did not decode');
  return terms;
}

const acknowledgement = 'Payment received\nbuzz-payment-v1:' + request.id + ':' + paymentHash;
const proof = 'Payment proof\nbuzz-payment-v1:' + request.id + ':' + paymentHash + ':' + preimage;

it.each([
  ['acknowledgement from the requester', acknowledgement, peer, {}, true],
  ['proof from the payer', proof, me, {}, true],
  ['acknowledgement from the payer', acknowledgement, me, {}, false],
  ['incorrect preimage', proof.slice(0, -64) + '08'.repeat(32), me, {}, false],
  ['different invoice hash', proof.replace(paymentHash, '9'.repeat(64)), me, {}, false],
  ['different request', proof.replace(request.id, '9'.repeat(64)), me, {}, false],
  ['different conversation', proof, me, { conversationId: 'c'.repeat(64) }, false],
  ['undelivered acknowledgement', acknowledgement, peer, { status: 'failed' }, false],
  ['unsent proof', proof, me, { status: 'sending' }, false],
] as const)('recognizes chat settlement for %s', (_case, content, pubkey, extra, paid) => {
  const receipt = message('2'.repeat(64), { content, pubkey, ...extra });
  expect(hasChatReceipt([request, receipt], request, readTerms().paymentHash)).toBe(paid);
});

function mockWallet() {
  return {
    kind: 'nwc' as const, label: 'In-memory wallet', getBalance: vi.fn(), close: vi.fn(),
    payInvoice: vi.fn<WalletBackend['payInvoice']>(),
    makeInvoice: vi.fn<WalletBackend['makeInvoice']>().mockResolvedValue(invoice),
    listTransactions: vi.fn<WalletBackend['listTransactions']>().mockResolvedValue([]),
    estimateFee: vi.fn().mockResolvedValue(2),
  } satisfies WalletBackend;
}

it('checks direction, amount and hash in recent transactions and in Lightning history', async () => {
  const terms = readTerms();
  const signal = new AbortController().signal;
  const listLightningTransactions = vi.fn<NonNullable<WalletBackend['listLightningTransactions']>>();
  const wallet = { ...mockWallet(), kind: 'spark' as const, listLightningTransactions };
  const row: WalletTx = { id: 'transfer', direction: 'incoming', amountSats: 42, paymentHash, createdAt: NOW, status: 'completed' };
  const record: LightningHistoryRecord = { type: 'incoming', payment_hash: paymentHash, amount: 42_000,
    created_at: NOW, fees_paid: 0, state: 'settled' };
  const lookup = () => chatInvoiceState(wallet, terms, 'incoming', signal);
  wallet.listTransactions.mockResolvedValueOnce([row]);
  expect(await lookup()).toBe('completed');
  expect(listLightningTransactions).not.toHaveBeenCalled();
  wallet.listTransactions.mockResolvedValue([{ ...row, direction: 'outgoing' }, { ...row, amountSats: 43 }, { ...row, paymentHash: peer }]);
  listLightningTransactions.mockResolvedValueOnce([{ ...record, type: 'outgoing' }, { ...record, amount: 42_001 },
    { ...record, payment_hash: peer }]);
  expect(await lookup()).toBeUndefined();
  expect(listLightningTransactions).toHaveBeenCalledWith(expect.objectContaining({
    paymentHash, from: NOW, type: 'incoming', unpaid: true, signal,
  }));
  for (const [state, expected] of [['accepted', 'pending'], ['expired', 'failed'], ['settled', 'completed']] as const) {
    listLightningTransactions.mockResolvedValueOnce([{ ...record, state }]);
    expect(await lookup()).toBe(expected);
  }
});

const sendText = vi.fn<(id: string, content: string) => Promise<void>>();
let backend: ReturnType<typeof mockWallet>;
const connect = vi.fn(async () => backend);
vi.mock('@/hooks/useDM', () => ({ useDM: () => ({ sendText }) }));
vi.mock('@/hooks/useWallet', () => ({ useWallet: () => ({ configured: 'nwc', status: 'ready', backend, connect }) }));
vi.mock('@/hooks/useCurrentUser', () => ({ useCurrentUser: () => ({ user: { pubkey: me } }) }));

function showCard(client: QueryClient, item = request, viewer = me) {
  const conversation: Conversation = {
    id: item.conversationId, participants: [item.conversationId], isSelf: false, isGroup: false, messages: [item],
    reactions: new Map(), editedIds: new Set(), lastActivity: NOW, unreadCount: 0, unread: [], unreadMentions: 0,
    isRequest: false, usesLegacy: false, peerReadUntil: 0, disappearAfter: 0,
  };
  return render(createElement(QueryClientProvider, { client }, createElement(ChatPaymentCard, {
    message: item, terms: readTerms(item.content), conversation, viewer,
  })));
}

describe('chat payment controls', () => {
  let client: QueryClient;
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue((NOW + 1) * 1000);
    backend = mockWallet();
    connect.mockClear();
    sendText.mockReset().mockResolvedValue(undefined);
    localStorage.setItem('nostr-buzz:wallet:' + me, JSON.stringify({ kind: 'nwc', secret: 'fixture', instance: 'wallet-1' }));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    cleanup();
    client.clear();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('follows a payment that starts or ends elsewhere, also when built with the React Compiler', async () => {
    showCard(client);
    expect(screen.getByRole('status')).toHaveTextContent('Awaiting payment');
    const key = 'nostr-buzz:chat-payment:' + me + ':wallet-1:' + paymentHash;
    for (const [state, text] of [['pending', 'Payment pending'], ['completed', 'Paid']] as const) {
      localStorage.setItem(key, state);
      act(() => { window.dispatchEvent(new StorageEvent('storage', { key })); });
      expect(screen.getByRole('status')).toHaveTextContent(text);
    }
  });

  it('sends only a signed invoice matching the whole-sat amount and the note', async () => {
    const onClose = vi.fn();
    render(createElement(RequestPaymentDialog, { conversationId: peer, onClose }));
    const amount = await screen.findByRole('textbox', { name: 'Amount in sats' });
    const submit = screen.getByRole('button', { name: 'Send request' });
    for (const value of ['', '0', '-1', '1.5', '1e2', '9007199254741']) {
      fireEvent.change(amount, { target: { value } });
      expect(submit).toBeDisabled();
    }
    expect(backend.makeInvoice).not.toHaveBeenCalled();
    fireEvent.change(amount, { target: { value: '43' } });
    fireEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid invoice/i);
    expect(sendText).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.change(amount, { target: { value: '42' } });
    fireEvent.change(screen.getByRole('textbox', { name: /description/i }), { target: { value: '  Lunch split  ' } });
    fireEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(backend.makeInvoice).toHaveBeenLastCalledWith(42, 'Lunch split');
    expect(sendText.mock.calls).toEqual([[peer, 'lightning:' + invoice + '\n\nLunch split']]);
    expect(readTerms(sendText.mock.calls[0][1])).toMatchObject({ note: 'Lunch split', sats: 42, paymentHash });
    expect(backend.payInvoice).not.toHaveBeenCalled();
  });

  it.each([
    { outcome: 'proved', result: { paymentHash, preimage }, paid: true },
    { outcome: 'uncertain', result: new Error('Payment outcome unknown'), paid: false },
    { outcome: 'wrong preimage', result: { paymentHash, preimage: '08'.repeat(32) }, paid: false },
    { outcome: 'different hash', result: { paymentHash: peer, preimage }, paid: false },
    { outcome: 'wallet still pending', result: { paymentHash, preimage, pending: true }, paid: false },
  ])('submits one payment across repeated confirmation and remount ($outcome)', async ({ result, paid }) => {
    const payment = Promise.withResolvers<WalletPaymentResult>();
    backend.payInvoice.mockReturnValueOnce(payment.promise);
    const view = showCard(client);
    expect(connect).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Pay' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Confirm payment' }));
    await waitFor(() => expect(dialog.getByText('42 sats')).toBeVisible());
    expect(await dialog.findByText(/fee.*2 sats/i)).toBeVisible();
    const confirm = dialog.getByRole('button', { name: 'Confirm payment' });
    await waitFor(() => expect(confirm).toBeEnabled());
    expect(backend.payInvoice).not.toHaveBeenCalled();
    act(() => { confirm.click(); confirm.click(); });
    await waitFor(() => expect(backend.payInvoice.mock.calls).toEqual([[invoice]]));
    await act(async () => {
      if (result instanceof Error) payment.reject(result);
      else payment.resolve(result);
    });
    const status = paid ? 'Paid' : 'Payment pending';
    await screen.findByText(status);
    expect(sendText.mock.calls).toEqual(paid ? [[peer, proof, { noWait: true }]] : []);
    view.unmount();
    client.clear();
    showCard(client);
    expect(await screen.findByText(status)).toBeVisible();
    if (!paid) {
      fireEvent.click(screen.getByRole('button', { name: 'Check payment' }));
      await waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
    }
    expect(screen.queryByRole('button', { name: /^(Pay|Confirm payment)$/ })).toBeNull();
    expect(backend.payInvoice.mock.calls).toEqual([[invoice]]);
  });

  it.each([['completed', 'Paid'], ['pending', 'Payment pending']] as const)(
    'blocks confirmation when outgoing history reports an existing %s payment', async (state, status) => {
      const history = Promise.withResolvers<WalletTx[]>();
      backend.listTransactions.mockReturnValue(history.promise);
      showCard(client);
      fireEvent.click(screen.getByRole('button', { name: 'Pay' }));
      const dialog = within(await screen.findByRole('dialog', { name: 'Confirm payment' }));
      const confirm = dialog.getByRole('button', { name: 'Confirm payment' });
      expect(confirm).toBeDisabled();
      await act(async () => history.resolve([{ id: 'prior-payment', direction: 'outgoing', status: state,
        paymentHash, createdAt: NOW, amountSats: 42 }]));
      await dialog.findByText(status);
      expect(confirm).toBeDisabled();
      fireEvent.click(confirm);
      expect(backend.payInvoice).not.toHaveBeenCalled();
    },
  );

  it('requires a successful history check before enabling payment after a network error', async () => {
    backend.listTransactions.mockRejectedValueOnce(new Error('Connection lost'));
    showCard(client);
    fireEvent.click(screen.getByRole('button', { name: 'Pay' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Confirm payment' }));
    const confirm = dialog.getByRole('button', { name: 'Confirm payment' });
    expect(await dialog.findByRole('alert')).toHaveTextContent(/history/i);
    expect(confirm).toBeDisabled();
    fireEvent.click(dialog.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(confirm).toBeEnabled());
    expect(backend.payInvoice).not.toHaveBeenCalled();
  });

  it('stops a confirmed invoice that expired while the dialog was open', async () => {
    showCard(client);
    fireEvent.click(screen.getByRole('button', { name: 'Pay' }));
    const confirm = await screen.findByRole('button', { name: 'Confirm payment' });
    await waitFor(() => expect(confirm).toBeEnabled());
    vi.mocked(Date.now).mockReturnValue((NOW + 3600) * 1000);
    fireEvent.click(confirm);
    expect(await screen.findByRole('alert')).toHaveTextContent(/expired/i);
    expect(backend.payInvoice).not.toHaveBeenCalled();
  });

  it('sends a requester acknowledgement once after its wallet reports settlement', async () => {
    const mine = { ...request, pubkey: me, tags: [['p', peer]] };
    backend.listTransactions.mockResolvedValue([{ id: 'deposit', createdAt: NOW, direction: 'incoming',
      amountSats: 42, paymentHash, status: 'completed' }]);
    showCard(client, mine);
    await screen.findByText('Paid');
    await waitFor(() => expect(sendText.mock.calls).toEqual([[peer, acknowledgement, { noWait: true }]]));
    expect(backend.payInvoice).not.toHaveBeenCalled();
  });
});
