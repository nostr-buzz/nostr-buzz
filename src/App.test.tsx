import { fireEvent, render, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import App from './App';
import { SocialSidebar } from './components/social/SocialSidebar';
import { LightningAddressDialog } from './components/wallet/SparkDialogs';
import { TestApp } from './test/TestApp';

// Menu interaction tests need the real provider but no connections to public relays.
vi.mock('@/lib/relayPool', async (original) => {
  const { MockRelay } = await import('@nostrify/nostrify/test');
  return {
    ...await original<typeof import('@/lib/relayPool')>(),
    PooledRelay: vi.fn(function () { return new MockRelay(); }),
  };
});

test('App', () => {
  render(<App />);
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
  const view = render(<SocialSidebar compact />, { wrapper: TestApp });
  try {
    const region = within(await view.findByRole('region', { name: 'Support nostr.buzz' }));
    const qr = region.getByRole('link', { name: 'Zap with your nostr.buzz wallet' });
    expect(qr.querySelector('canvas')).toBeInTheDocument();
    await view.findByText('Could not update the ranking.', {}, { timeout: 4000 });
    expect(qr).toBeVisible();
    expect(qr).toHaveAttribute('href', '/wallet?zap=nostr.buzz%40nostr.buzz');
    expect(region.queryByRole('link', { name: 'Open wallet' })).not.toBeInTheDocument();
  } finally {
    view.unmount();
    vi.unstubAllGlobals();
  }
});

test.each([
  { menuName: 'account', triggerName: /^Open account menu for /, itemName: /^View profile of / },
  { menuName: 'app switcher', triggerName: /^Switch section$/, itemName: /^Wallet$/ },
])('opening the social sidebar $menuName menu leaves the document interactive', async ({ triggerName, itemName }) => {
  const pubkey = '1'.repeat(64);
  localStorage.setItem('nostr:login', JSON.stringify([{
    id: 'extension:' + pubkey, type: 'extension', pubkey, createdAt: new Date().toISOString(), data: null,
  }]));
  window.history.replaceState(null, '', '/social/people');
  const screen = render(<App />);
  try {
    const trigger = await screen.findByRole('button', { name: triggerName });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await screen.findByRole('menu');
    // Menu items fade in a moment after the menu opens, and the menu may re-render meanwhile.
    await waitFor(() => expect(within(screen.getByRole('menu')).getByRole('menuitem', { name: itemName })).toBeVisible());
    expect(document.body).not.toHaveAttribute('data-scroll-locked');
    expect(document.body.style.pointerEvents).not.toBe('none');
  } finally {
    screen.unmount();
    localStorage.removeItem('nostr:login');
    window.history.replaceState(null, '', '/');
  }
});
