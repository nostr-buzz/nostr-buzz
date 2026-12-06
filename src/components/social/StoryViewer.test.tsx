import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { useStoryMedia } from '@/hooks/useStories';
import type { StorySlide } from '@/lib/social/stories';
import { StoryViewer } from './StoryViewer';

vi.mock('@/components/chat/UserAvatar', () => ({ UserAvatar: () => null, AuthorName: () => 'Story author' }));
vi.mock('@/hooks/useStories', () => ({ useStoryMedia: vi.fn(() => ({ src: 'blob:photo', retry: vi.fn() })) }));

const now = 1_800_000_000;
const slide = (id: string, seconds: number): StorySlide => ({
  id, pubkey: 'a'.repeat(64), text: id, caption: '', createdAt: now - 10, expiresAt: now + seconds, private: false,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now * 1000);
  vi.clearAllMocks();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

test('a paused viewer advances at the exact expiration boundary and closes when the last slide expires', () => {
  const onSeen = vi.fn(), onClose = vi.fn();
  render(<StoryViewer stories={[slide('First', 2), slide('Second', 4)]} initialId="First" onClose={onClose} onSeen={onSeen} />);
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  expect(screen.getByText('First')).toBeVisible();
  act(() => vi.advanceTimersByTime(2000));
  expect(screen.queryByText('First')).toBeNull();
  expect(screen.getByText('Second')).toBeVisible();
  expect(onSeen.mock.calls).toEqual([['First'], ['Second']]);
  act(() => vi.advanceTimersByTime(2000));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onClose).toHaveBeenCalledOnce();
});

test('sensitive media waits for consent and a decoded image before recording a view', () => {
  const onSeen = vi.fn();
  const photo: StorySlide = { ...slide('Photo', 20), warning: 'Bright light', text: '',
    media: { type: 'image', mime: 'image/png', url: 'https://media.example/photo.png' }, alt: 'Dawn' };
  render(<StoryViewer stories={[photo]} initialId={photo.id} onClose={vi.fn()} onSeen={onSeen} />);
  expect(useStoryMedia).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Show story' }));
  const image = screen.getByRole('img', { name: 'Dawn' });
  expect(onSeen).not.toHaveBeenCalled();
  fireEvent.load(image);
  expect(onSeen.mock.calls).toEqual([['Photo']]);
});

test('profile highlights play after expiry and never record a live-story view', () => {
  const onSeen = vi.fn(), onClose = vi.fn();
  render(<StoryViewer highlight stories={[slide('Pinned', -1)]} initialId="Pinned" onClose={onClose} onSeen={onSeen} />);
  expect(screen.getByRole('dialog', { name: 'Highlight' })).toBeVisible();
  expect(screen.getByText('Pinned')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onSeen).not.toHaveBeenCalled();
});

test('one progress bar describes the active slide and its position when moving between authors', () => {
  const stories = [slide('Morning', 90), slide('Afternoon', 90), { ...slide('Hello', 90), pubkey: 'b'.repeat(64) }];
  render(<StoryViewer stories={stories} initialId="Afternoon" onClose={vi.fn()} onSeen={vi.fn()} />);
  const progress = () => screen.getByRole('progressbar');
  expect(progress()).toHaveAccessibleName('Slide progress');
  expect(progress()).toHaveAccessibleDescription('Story 2 of 2');
  act(() => vi.advanceTimersByTime(500));
  expect((progress() as HTMLProgressElement).value).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('Hello')).toBeVisible();
  expect(progress()).toHaveAccessibleDescription('Story 1 of 1');
  expect((progress() as HTMLProgressElement).value).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
  expect(progress()).toHaveAccessibleDescription('Story 2 of 2');
});
