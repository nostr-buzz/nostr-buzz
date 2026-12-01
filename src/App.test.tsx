import { fireEvent, render, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import App from './App';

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

test.each([
  { menuName: 'account', triggerName: /^Open account menu for /, itemName: /^My profile$/ },
  { menuName: 'app switcher', triggerName: /^Switch between Messenger, Social and Wallet$/, itemName: /^Messenger/ },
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
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: itemName })).toBeVisible();
    expect(document.body).not.toHaveAttribute('data-scroll-locked');
    expect(document.body.style.pointerEvents).not.toBe('none');
  } finally {
    screen.unmount();
    localStorage.removeItem('nostr:login');
    window.history.replaceState(null, '', '/');
  }
});
