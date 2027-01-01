import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools';
import { NPool, type NRelay1 } from '@nostrify/nostrify';
import { AuthorName } from './components/chat/UserAvatar';
import { storedAuthor } from './lib/authorCache';
import QRCode from 'qrcode';
import { beforeAll, expect, test, vi } from 'vitest';

import App from './App';
import { HostSchedules } from './components/meeting/MeetingSchedule';
import { PostCard } from './components/social/PostCard';
import { MobileSupporters, SocialSidebar } from './components/social/SocialSidebar';
import { PaymentQRCode } from './components/wallet/PaymentQRCode';
import { WalletProvider } from './components/wallet/WalletProvider';
import { LightningAddressDialog } from './components/wallet/SparkDialogs';
import * as blockList from './hooks/useBlockList';
import type { PostZap } from './hooks/useSocial';
import { fetchLinkPreview } from './lib/linkPreview';
import { createLocalPlan, planPath, readPlanInvite, removeLocalPlan } from './lib/meetings/localSchedule';
import type { Supporter } from './lib/social/supporters';
import { NwcWallet } from './lib/wallet/nwc';
import { readStoredWallet } from './lib/wallet/storage';
import { TestApp } from './test/TestApp';

// Menu interaction tests need the real provider but no connections to public relays.
vi.mock('@/lib/relayPool', async (original) => {
  const { MockRelay } = await import('@nostrify/nostrify/test');
  return {
    ...await original<typeof import('@/lib/relayPool')>(),
    PooledRelay: vi.fn(function () { return new MockRelay(); }),
  };
});

// The signed-in app and its pages load on demand, and here each file is compiled the first time it
// is asked for. On a slow machine that took longer than a test may, so it is done before them.
beforeAll(async () => {
  await Promise.all([
    import('./AppRouter'),
    import('./components/social/SocialLayout'),
    import('./pages/social/PeoplePage'),
    import('./pages/WalletPage'),
    import('./pages/MeetingHub'),
  ]);
}, 120_000);

test('App', () => {
  render(<App />);
});

test('a post keeps one action row as zaps arrive and its counters update', async () => {
  const post = { id: '1'.repeat(64), pubkey: '2'.repeat(64), kind: 1, created_at: 1, content: 'Morning walk', tags: [], sig: '3'.repeat(128) };
  const zap: PostZap = { paymentHash: '4'.repeat(64), requestId: '5'.repeat(64), targetId: post.id,
    actor: '', anonymous: true, sats: 25, comment: '', verified: true };
  // As in the app, every post sits inside the wallet (its zap button can pay in one press).
  const card = (likes: number, zaps: PostZap[]) => <WalletProvider><PostCard event={post} stats={{
    needsExternalIssuer: () => false,
    forPost: () => ({ likes, zaps, replies: 0, reposts: 1, reactions: [], myReposts: [], reportedBy: [], incomingLikeIds: [], likers: [], reposters: [] }),
  }} /></WalletProvider>;
  const view = render(card(0, []), { wrapper: TestApp });
  try {
    const article = within(await view.findByRole('article'));
    const reply = article.getByRole('button', { name: 'Reply (0)' });
    for (const likes of [1, 2, 3]) view.rerender(card(likes, [zap]));
    expect(article.getAllByRole('button', { name: /^Reply \(/ })).toHaveLength(1);
    expect(article.getByRole('button', { name: 'Repost (1)' })).toBeVisible();
    expect(article.getByRole('button', { name: 'Like (3)' })).toBeVisible();
    expect(article.getByRole('button', { name: 'Share' })).toBeVisible();
    expect(article.getByRole('button', { name: 'Send a zap' })).toBeVisible();
    expect(article.getByRole('region', { name: 'Zap activity' })).toHaveTextContent('25 sats');
    view.rerender(card(4, []));
    expect(article.queryByRole('region', { name: 'Zap activity' })).toBeNull();
    expect(article.getByRole('button', { name: 'Reply (0)' })).toBe(reply);
    expect(article.getByRole('button', { name: 'Like (4)' })).toBeVisible();
  } finally { view.unmount(); }
});

test('scheduled meetings and shared invitation previews work with the meeting service offline', async () => {
  const fetch = vi.fn().mockRejectedValue(new TypeError('offline'));
  vi.stubGlobal('fetch', fetch);
  const owner = 'a'.repeat(64);
  const view = render(<HostSchedules owner={owner} />, { wrapper: TestApp });
  let slug: string | undefined;
  try {
    const input = {
      title: 'جلسهٔ فردا', owner, waitingRoom: true, locked: false,
      schedule: { startsAt: Math.floor(Date.now() / 1000) + 3600, reminderMinutes: 15 as const },
    };
    const plan = await act(() => createLocalPlan(input));
    slug = plan.slug;
    const invite = new URL(planPath(plan), location.origin);
    expect(view.getByRole('link', { name: /جلسهٔ فردا/ })).toHaveAttribute('href', planPath(plan));
    view.rerender(<HostSchedules owner={'b'.repeat(64)} />);
    expect(view.queryByRole('link')).toBeNull();
    view.rerender(<HostSchedules owner={owner} />);
    expect(view.getByRole('link')).toBeVisible();
    expect(readPlanInvite(slug, invite.hash)).toEqual(plan);
    expect(readPlanInvite(slug, invite.hash.slice(0, -2))).toBeUndefined();
    expect(await fetchLinkPreview(invite.href)).toMatchObject({ url: invite.href, title: 'Scheduled meeting' });
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    if (slug) removeLocalPlan(owner, slug);
    vi.unstubAllGlobals();
  }
});

test('a live supporter receipt updates the visible total and rank while the initial read is pending', async () => {
  let emit: (rows: Supporter[]) => void;
  let streamUrl: string | undefined;
  const closed = vi.fn();
  const snapshot = { address: 'nostr.buzz@nostr.buzz', recipient: 'ac4ceef450def19ff690bf640ca6f29df1be47490876513094c79dfbc38985df', active: true };
  class Stream {
    onmessage?: (message: { data: string }) => void;
    close = closed;
    constructor(url: string) {
      streamUrl = url;
      emit = supporters => this.onmessage?.({ data: JSON.stringify({ ...snapshot, supporters }) });
    }
  }
  vi.stubGlobal('EventSource', Stream);
  const slow = Promise.withResolvers<Response>();
  const fetch = vi.fn((_url: string) => slow.promise);
  vi.stubGlobal('fetch', fetch);
  const first = { pubkey: '1'.repeat(64), sats: 200, message: 'Thanks for the app' };
  const other = { pubkey: '2'.repeat(64), sats: 210, message: 'Blocked comment' };
  const anon = { pubkey: null, id: 'a'.repeat(64), sats: 100, message: '<em>Thank you</em>' };
  const blocked = vi.spyOn(blockList, 'useBlockedSet').mockReturnValue(new Set([other.pubkey]));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><MobileSupporters /></QueryClientProvider>, { wrapper: TestApp });
  try {
    const trigger = await view.findByRole('button', { name: 'Supporters' });
    expect(view.queryByRole('dialog')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    await view.findByRole('dialog', { name: 'Supporters' });
    await waitFor(() => expect(emit).toBeTypeOf('function'));
    expect(streamUrl).toMatch(/\/social\/supporters\/live\?v=2$/);
    expect(fetch.mock.calls[0][0]).toMatch(/\/social\/supporters\?v=2$/);
    act(() => emit([other, first, anon]));
    const row = (sats: string) => view.getByText(sats).closest('li');
    await view.findByText('200 sats');
    expect(row('200 sats')).toHaveTextContent(/^2/);
    expect(row('200 sats')?.querySelector('a')).toHaveAttribute('href', '/' + nip19.npubEncode(first.pubkey));
    expect(row('200 sats')).toHaveTextContent(first.message);
    expect(row('210 sats')).toHaveTextContent('Blocked');
    expect(view.queryByText(other.message)).toBeNull();
    expect(row('100 sats')).toHaveTextContent('Anonymous');
    expect(row('100 sats')).toHaveTextContent(anon.message);
    expect(row('100 sats')?.querySelector('a, em, img')).toBeNull();
    const lookups = client.getQueryCache().findAll({ queryKey: ['nostr', 'contact-profiles'] }).map(q => q.queryKey[2]);
    expect(lookups).toContainEqual([first.pubkey]);
    expect(lookups.flat()).not.toContain(anon.id);
    expect(lookups.flat()).not.toContain(other.pubkey);
    act(() => emit([{ ...first, sats: 221, message: 'Latest comment' }, other, anon]));
    await view.findByText('221 sats');
    expect(row('221 sats')).toHaveTextContent(/^1/);
    expect(row('221 sats')).toHaveTextContent('Latest comment');
    await act(async () => slow.resolve(Response.json({ ...snapshot, supporters: [] })));
    expect(row('221 sats')).toHaveTextContent(/^1/);
    act(() => emit([{ ...anon, id: 'invalid' }]));
    expect(row('221 sats')).toHaveTextContent('Latest comment');
    // Relay history cannot reconstruct ordinary Lightning credits after an HTTP outage.
    fetch.mockImplementation(async () => new Response(null, { status: 503 }));
    fetch.mockClear();
    await act(async () => { await client.refetchQueries({ queryKey: ['social', 'supporters'] }); });
    expect(await view.findByText('Could not update the ranking.')).toBeVisible();
    expect(row('100 sats')).toHaveTextContent(anon.message);
    expect(fetch.mock.calls.every(([url]) => url.endsWith('/social/supporters?v=2'))).toBe(true);
    fireEvent.click(view.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
    expect(location.hash).not.toBe('#supporters');
  } finally {
    view.unmount();
    client.clear();
    blocked.mockRestore();
    vi.unstubAllGlobals();
  }
  expect(closed).toHaveBeenCalled();
});

test('editing a wallet address checks availability and updates the receiving address', async () => {
  const addresses = {
    domain: 'nostr.buzz', get: async () => 'alice@nostr.buzz', ownedName: async () => 'alice',
    available: async (name: string) => name === 'new-alice',
    rename: vi.fn(async () => 'new-alice@nostr.buzz'), register: vi.fn(), remove: vi.fn(),
  };
  const view = render(<LightningAddressDialog open addresses={addresses} onOpenChange={() => {}} />, { wrapper: TestApp });
  try {
    fireEvent.click(await view.findByRole('button', { name: 'Edit address' }));
    const save = view.getByRole('button', { name: 'Save address' });
    expect(save).toBeDisabled();
    const field = view.getByRole('textbox', { name: 'Name' });
    fireEvent.change(field, { target: { value: 'taken' } });
    await view.findByText('Taken. Try another.');
    expect(save).toBeDisabled();
    fireEvent.change(field, { target: { value: 'new-alice' } });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await view.findByRole('button', { name: 'new-alice@nostr.buzz' });
    expect(addresses.rename).toHaveBeenCalledWith('alice', 'new-alice');
    expect(addresses.register).not.toHaveBeenCalled();
    expect(addresses.remove).not.toHaveBeenCalled();
  } finally { view.unmount(); }
});

test('the support wallet QR stays available when the ranking request fails', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
  const encode = vi.spyOn(QRCode, 'toCanvas');
  const view = render(<SocialSidebar />, { wrapper: TestApp });
  try {
    const region = within(await view.findByRole('region', { name: 'Support nostr.buzz' }));
    const qr = region.getByRole('link', { name: 'Zap with your nostr.buzz wallet' });
    // Drawn in an effect, which a busy computer can run a moment after the box shows.
    await waitFor(() => expect(encode).toHaveBeenCalledWith(qr.querySelector('canvas'), 'nostr.buzz@nostr.buzz',
      expect.objectContaining({ margin: 4 }), expect.any(Function)));
    await view.findByText('Could not update the ranking.', {}, { timeout: 4000 });
    expect(qr).toBeVisible();
    expect(qr).toHaveAttribute('href', '/wallet?zap=nostr.buzz%40nostr.buzz');
    expect(region.getByRole('button', { name: 'Get a Lightning invoice' })).toBeVisible();
    expect(region.queryByRole('link', { name: 'Open wallet' })).not.toBeInTheDocument();
  } finally {
    view.unmount();
    encode.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('fixed invoice QR encodes the bare uppercase BOLT11 for mobile scanners', () => {
  const encode = vi.spyOn(QRCode, 'toCanvas');
  try {
    const invoice = 'lnbc10n1example';
    const view = render(<PaymentQRCode invoice={invoice} />);
    expect(encode).toHaveBeenCalledWith(view.container.querySelector('canvas'), invoice.toUpperCase(),
      expect.objectContaining({ margin: 4 }), expect.any(Function));
  } finally {
    encode.mockRestore();
  }
});

function mockViewport(desktop: boolean) {
  return vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: desktop && query === '(min-width: 48rem)', media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
}

test.each([
  { menuName: 'account', triggerName: /^Open account menu for /, itemName: /^View profile of / },
  { menuName: 'app switcher', triggerName: /Switch section$/, itemName: /^More$/ },
])('opening the social sidebar $menuName menu leaves the document interactive', async ({ triggerName, itemName }) => {
  const pubkey = '1'.repeat(64);
  localStorage.setItem('nostr:login', JSON.stringify([{
    id: 'extension:' + pubkey, type: 'extension', pubkey, createdAt: new Date().toISOString(), data: null,
  }]));
  window.history.replaceState(null, '', '/social/people');
  // The sidebar rail is drawn only on screens wide enough to show it.
  const media = mockViewport(true);
  const screen = render(<App />);
  try {
    // The logged-in app loads in its own chunk: the first render waits for it.
    const trigger = await screen.findByRole('button', { name: triggerName }, { timeout: 10_000 });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await screen.findByRole('menu');
    // Menu items fade in a moment after the menu opens, and the menu may re-render meanwhile.
    await waitFor(() => expect(within(screen.getByRole('menu')).getByRole('menuitem', { name: itemName })).toBeVisible());
    expect(document.body).not.toHaveAttribute('data-scroll-locked');
    expect(document.body.style.pointerEvents).not.toBe('none');
  } finally {
    screen.unmount();
    media.mockRestore();
    localStorage.removeItem('nostr:login');
    window.history.replaceState(null, '', '/');
  }
});

test('leaving Wallet discards the pairing sheet and its draft before returning', async () => {
  const key = generateSecretKey();
  const pubkey = getPublicKey(key);
  const uri = 'nostr+walletconnect://' + getPublicKey(generateSecretKey()) + '?relay=wss://wallet.invalid&secret=' + '21'.repeat(32);
  let answer!: (balance: number) => void;
  const balance = vi.spyOn(NwcWallet.prototype, 'getBalance').mockImplementationOnce(() => new Promise(resolve => { answer = resolve; })).mockResolvedValue(42);
  const history = vi.spyOn(NwcWallet.prototype, 'listTransactions').mockResolvedValue([]);
  localStorage.setItem('nostr:login', JSON.stringify([{
    id: 'nsec:' + pubkey, type: 'nsec', pubkey, createdAt: new Date().toISOString(), data: { nsec: nip19.nsecEncode(key) },
  }]));
  window.history.replaceState(null, '', '/wallet');
  const media = mockViewport(false);
  const screen = render(<App />);
  const visit = (path: string) => act(() => {
    window.history.pushState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  try {
    const openSheet = async () => fireEvent.click(await screen.findByRole('button', { name: /^Connect a wallet/ }));
    await openSheet();
    fireEvent.change(await screen.findByRole('textbox', { name: 'Connection string' }), { target: { value: uri } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(balance).toHaveBeenCalledTimes(1);
    await visit('/meeting');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.style.pointerEvents).not.toBe('none');
    await act(async () => { answer(42); });
    expect(readStoredWallet(pubkey)).toBeNull();
    await visit('/wallet');
    await openSheet();
    const field = await screen.findByRole('textbox', { name: 'Connection string' });
    expect(field).toHaveValue('');
    fireEvent.change(field, { target: { value: uri } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await screen.findByRole('button', { name: 'Receive' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(readStoredWallet(pubkey)).toMatchObject({ kind: 'nwc', encrypted: true });
  } finally {
    screen.unmount();
    media.mockRestore();
    balance.mockRestore();
    history.mockRestore();
    localStorage.removeItem('nostr-buzz:wallet:' + pubkey);
    localStorage.removeItem('nostr:login');
    window.history.replaceState(null, '', '/');
  }
});

test('chat restores the last valid author on the first render and requests only newer metadata', async () => {
  const key = generateSecretKey();
  const pubkey = getPublicKey(key);
  const event = (created_at: number, content: string) => finalizeEvent({ kind: 0, tags: [], created_at, content }, key);
  const original = event(100, JSON.stringify({ name: 'Old name', picture: 'https://example.org/old.png' }));
  const updated = event(104, JSON.stringify({ name: 'New name', picture: 'https://example.org/new.png' }));
  const query = vi.fn<NRelay1['query']>().mockResolvedValue([original]);
  const relay = vi.spyOn(NPool.prototype, 'relay').mockReturnValue({ query } as unknown as NRelay1);
  const open = () => render(<AuthorName pubkey={pubkey} />, { wrapper: TestApp });
  let view = open();
  try {
    await view.findByText('Old name');
    await waitFor(() => expect(storedAuthor(pubkey)?.event.id).toBe(original.id));
    view.unmount();
    const unchanged = Promise.withResolvers<typeof original[]>();
    query.mockClear().mockReturnValue(unchanged.promise);
    view = open();
    expect(await view.findByText('Old name')).toBeVisible();
    await waitFor(() => expect(query).toHaveBeenCalledWith([{ kinds: [0], authors: [pubkey], limit: 1, since: 101 }], expect.anything()));
    await act(async () => { unchanged.resolve([]); });
    expect(view.getByText('Old name')).toBeVisible();
    view.unmount();
    query.mockResolvedValue([updated, event(105, 'invalid metadata'), original]);
    view = open();
    await view.findByText('New name');
    await waitFor(() => expect(storedAuthor(pubkey)?.metadata.picture).toBe('https://example.org/new.png'));
  } finally {
    view.unmount();
    relay.mockRestore();
  }
});
