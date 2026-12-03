import { expect, it, vi } from 'vitest';

import { unwrappedImageUrl } from './blobs';

vi.mock('@/lib/push/client', () => ({ PUSH_SERVER: 'https://push.nostr.buzz' }));

const inner = 'https://cdn.example/emojis/1.png?v=1';
const wrapped = `https://site.example/_next/image?url=${encodeURIComponent(inner)}&w=64&q=75`;

it('finds the real picture behind a resizer link', () => {
  expect(unwrappedImageUrl(wrapped)).toBe(inner);
});

it('leaves ordinary picture addresses alone', () => {
  expect(unwrappedImageUrl(inner)).toBeUndefined();
  expect(unwrappedImageUrl('https://site.example/image?url=https%3A%2F%2Fcdn.example%2Fa.png')).toBeUndefined();
});

it('refuses an inner address that is not plain https', () => {
  const wrap = (url: string) => `https://site.example/_next/image?url=${encodeURIComponent(url)}`;
  expect(unwrappedImageUrl(wrap('http://cdn.example/a.png'))).toBeUndefined();
  expect(unwrappedImageUrl(wrap('https://user:pass@cdn.example/a.png'))).toBeUndefined();
  expect(unwrappedImageUrl(wrap('javascript:alert(1)'))).toBeUndefined();
  expect(unwrappedImageUrl('https://site.example/_next/image')).toBeUndefined();
  expect(unwrappedImageUrl('not a url')).toBeUndefined();
});
