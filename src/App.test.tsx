import { fireEvent, render, within } from '@testing-library/react';
import { expect, test } from 'vitest';

import App from './App';

test('App', () => {
  render(<App />);
});

test('opening the social sidebar account menu leaves the document interactive', async () => {
  const pubkey = '1'.repeat(64);
  localStorage.setItem('nostr:login', JSON.stringify([{
    id: 'extension:' + pubkey, type: 'extension', pubkey, createdAt: new Date().toISOString(), data: null,
  }]));
  window.history.replaceState(null, '', '/social/people');
  const screen = render(<App />);
  try {
    const trigger = await screen.findByRole('button', { name: /^Open account menu for / });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'My profile' })).toBeVisible();
    expect(document.body).not.toHaveAttribute('data-scroll-locked');
    expect(document.body.style.pointerEvents).not.toBe('none');
  } finally {
    screen.unmount();
    localStorage.removeItem('nostr:login');
    window.history.replaceState(null, '', '/');
  }
});
