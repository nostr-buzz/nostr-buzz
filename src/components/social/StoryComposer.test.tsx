import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { nip19 } from 'nostr-tools';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { useCloseFriends } from '@/hooks/useStoryPrivacy';
import { shortNpub } from '@/lib/format';
import { STORY_MEDIA_LIMIT, storyFilterStyle, type StoryDraft, type StorySlide } from '@/lib/social/stories';
import { StoryComposer } from './StoryComposer';

const author = 'a'.repeat(64), ada = 'b'.repeat(64), sam = 'c'.repeat(64), guest = 'd'.repeat(64);
const slide: StorySlide = { id: 'story', pubkey: author, createdAt: 1, expiresAt: 86401, text: 'Draft', caption: '', private: false };
const send = vi.fn<(draft: StoryDraft) => Promise<StorySlide>>();
const saveFriends = vi.fn<(keys: string[]) => Promise<void>>();
let account: string;
let privacy: { friends: string[]; supported: boolean; isLoading: boolean; error: Error | null };

vi.mock('@/hooks/useCurrentUser', () => ({ useCurrentUser: () => ({ user: { pubkey: account } }) }));
vi.mock('@/hooks/useStories', () => ({ usePublishStory: () => useMutation({ mutationFn: send }) }));
vi.mock('@/hooks/useStoryPrivacy', () => ({ useCloseFriends: vi.fn(() => ({ ...privacy, saveFriends })) }));
vi.mock('@/hooks/useFollows', () => ({ useFollows: () => ({ data: [ada, sam] }) }));
vi.mock('@/hooks/useContactProfiles', () => ({ useContactProfiles: () => ({ data: [
  { pubkey: ada, metadata: { display_name: 'Ada' } }, { pubkey: sam, metadata: { name: 'Sam' } },
] }) }));

beforeEach(() => {
  account = author;
  privacy = { friends: [], supported: true, isLoading: false, error: null };
  send.mockReset().mockResolvedValue(slide);
  saveFriends.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:preview'; }
    static revokeObjectURL() {}
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function openComposer() {
  const client = new QueryClient();
  const onClose = vi.fn(), onPublished = vi.fn();
  const form = () => <QueryClientProvider client={client}><StoryComposer onClose={onClose} onPublished={onPublished} /></QueryClientProvider>;
  const view = render(form());
  return { onPublished, refresh: () => view.rerender(form()) };
}
const button = (name: string) => screen.getByRole('button', { name });
/** Opens a list by its label and taps one of its options. */
async function choose(label: string, option: string) {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(await screen.findByRole('option', { name: option }));
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
}
const audience = (value: 'friends' | 'public') => choose('Audience', value === 'friends' ? 'Close friends' : 'Public');
const typeStory = () => fireEvent.change(screen.getByLabelText('Story text'), { target: { value: 'Draft' } });
const toggle = (name: RegExp) => fireEvent.click(screen.getByRole('switch', { name }));

test('the composer enables close-friends reads only while the private audience is selected', async () => {
  vi.mocked(useCloseFriends).mockClear();
  openComposer();
  typeStory();
  expect(useCloseFriends).toHaveBeenLastCalledWith(false);
  expect(useCloseFriends).not.toHaveBeenCalledWith(true);
  await audience('friends');
  expect(useCloseFriends).toHaveBeenLastCalledWith(true);
  await audience('public');
  expect(useCloseFriends).toHaveBeenLastCalledWith(false);
});

test('camera and gallery use separate inputs; the preview and public payload use the selected preset and lifetime', async () => {
  const { onPublished } = openComposer();
  const gallery = screen.getByLabelText('Gallery');
  expect(gallery).not.toHaveAttribute('capture');
  expect(screen.getByLabelText('Take photo')).toHaveAttribute('accept', 'image/*');
  expect(screen.getByLabelText('Record video')).toHaveAttribute('accept', 'video/*');
  expect(screen.getByLabelText('Record video')).toHaveAttribute('capture', 'environment');
  expect(screen.getByLabelText('Take photo')).toHaveAttribute('capture', 'environment');
  const expiry = screen.getByLabelText('Expires after');
  expect(expiry).toHaveTextContent('24 hours');
  fireEvent.click(expiry);
  expect((await screen.findAllByRole('option')).map(option => option.textContent)).toEqual(['1 hour', '6 hours', '12 hours', '24 hours']);
  fireEvent.click(expiry);
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
  const file = new File(['frame'], 'clip.webm', { type: 'video/webm' });
  fireEvent.change(gallery, { target: { files: [file] } });
  const preview = screen.getByLabelText(file.name).parentElement;
  fireEvent.click(button('Warm'));
  expect(preview).toHaveStyle({ filter: storyFilterStyle('warm') });
  fireEvent.click(button('Mono'));
  expect(preview).toHaveStyle({ filter: storyFilterStyle('mono') });
  await choose('Expires after', '6 hours');
  fireEvent.change(screen.getByLabelText('Caption (optional)'), { target: { value: 'A caption' } });
  fireEvent.click(button('Publish'));
  await waitFor(() => expect(onPublished).toHaveBeenCalledWith(slide));
  expect(send.mock.calls[0][0]).toEqual({ text: 'A caption', file, filter: 'mono', hours: 6 });
  expect(saveFriends).not.toHaveBeenCalled();
});

test('name and npub selection survive publish failure; retry keeps the audience and skips the acknowledged list write', async () => {
  privacy.friends = [ada];
  send.mockRejectedValueOnce(new Error('Relay offline'));
  const { onPublished } = openComposer();
  typeStory();
  await audience('friends');
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'sAm' } });
  toggle(/Sam/);
  fireEvent.change(search, { target: { value: nip19.npubEncode(guest) } });
  toggle(new RegExp(shortNpub(guest)));
  fireEvent.click(button('Save and publish'));
  await screen.findByText(/Relay offline/);
  expect(saveFriends).toHaveBeenCalledExactlyOnceWith([ada, sam, guest]);
  expect(send.mock.calls[0][0]).toMatchObject({ text: 'Draft', hours: 24, recipients: [ada, sam, guest] });
  fireEvent.click(button('Retry'));
  await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
  expect(saveFriends).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
});

test('a rejected replacement keeps the existing media, filter and caption; removal returns to a text story', async () => {
  const { onPublished } = openComposer();
  const chooser = screen.getByLabelText('Gallery');
  const pick = (file: File) => fireEvent.change(chooser, { target: { files: [file] } });
  const photo = new File(['photo'], 'frame.png', { type: 'image/png' });
  pick(photo);
  fireEvent.click(button('Warm'));
  fireEvent.change(screen.getByLabelText('Caption (optional)'), { target: { value: 'Keep me' } });
  const oversized = new File(['video'], 'large.mp4', { type: 'video/mp4' });
  Object.defineProperty(oversized, 'size', { value: STORY_MEDIA_LIMIT + 1 });
  const invalid = [
    [new File([], 'empty.png', { type: 'image/png' }), /empty/],
    [new File(['svg'], 'image.svg', { type: 'image/svg+xml' }), /supported/],
    [oversized, /up to/],
  ] as const;
  for (const [file, feedback] of invalid) {
    pick(file);
    expect(screen.getByRole('alert')).toHaveTextContent(feedback);
    expect(screen.getByAltText(photo.name)).toHaveAttribute('src', 'blob:preview');
    expect(button('Warm')).toHaveAttribute('aria-pressed', 'true');
  }
  fireEvent.click(button('Remove photo'));
  expect(screen.getByLabelText('Story text')).toHaveValue('Keep me');
  fireEvent.click(button('Publish'));
  await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0][0]).toEqual({ text: 'Keep me', hours: 24, background: '#78350f' });
});

test('explicit saves require a membership change and can be retried without publishing a story', async () => {
  privacy.friends = [sam, ada];
  saveFriends.mockRejectedValueOnce(new Error('Signer cancelled'));
  openComposer();
  await audience('friends');
  toggle(/Sam/);
  toggle(/Sam/);
  expect(button('Save list')).toBeDisabled();
  toggle(/Ada/);
  fireEvent.click(button('Save list'));
  await screen.findByText('Signer cancelled');
  expect(screen.getByRole('switch', { name: /Sam/ })).toBeChecked();
  fireEvent.click(button('Save list'));
  await waitFor(() => expect(button('Saved')).toBeDisabled());
  expect(saveFriends.mock.calls).toEqual([[[sam]], [[sam]]]);
  expect(send).not.toHaveBeenCalled();
});

test('private sharing requires support and a nonempty audience; public sharing ignores unsaved private edits', async () => {
  privacy.isLoading = true;
  privacy.friends = [author];
  const { refresh, onPublished } = openComposer();
  typeStory();
  await audience('friends');
  expect(button('Publish')).toBeDisabled();
  privacy.isLoading = false;
  privacy.supported = false;
  refresh();
  expect(button('Publish')).toBeDisabled();
  privacy.supported = true;
  refresh();
  expect(button('Publish')).toBeDisabled();
  toggle(/Ada/);
  await audience('public');
  fireEvent.click(button('Publish'));
  await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
  expect(saveFriends).not.toHaveBeenCalled();
  expect(send.mock.calls[0][0]).not.toHaveProperty('recipients');
});

test('a failed read followed by recovery cannot replace the saved list with a one-story selection', async () => {
  privacy.error = new Error('List unavailable');
  privacy.friends = [ada];
  const { refresh, onPublished } = openComposer();
  typeStory();
  await audience('friends');
  expect(screen.getByRole('switch', { name: /Ada/ })).not.toBeChecked();
  toggle(/Sam/);
  expect(button('Save list')).toBeDisabled();
  privacy.error = null;
  privacy.friends = [ada];
  refresh();
  expect(button('Save list')).toBeDisabled();
  fireEvent.click(button('Publish'));
  await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0][0].recipients).toEqual([sam]);
  expect(saveFriends).not.toHaveBeenCalled();
});

test('switching accounts while a save is pending discards the old draft and stops its publish continuation', async () => {
  const pending = Promise.withResolvers<void>();
  saveFriends.mockReturnValueOnce(pending.promise);
  const { refresh, onPublished } = openComposer();
  typeStory();
  await audience('friends');
  toggle(/Ada/);
  fireEvent.click(button('Save and publish'));
  expect(saveFriends).toHaveBeenCalledTimes(1);
  expect(button('Publishing…')).toBeDisabled();
  account = guest;
  refresh();
  await act(async () => { pending.resolve(); await pending.promise; });
  expect(screen.getByLabelText('Story text')).toHaveValue('');
  await audience('friends');
  expect(screen.getByRole('switch', { name: /Ada/ })).not.toBeChecked();
  expect(send).not.toHaveBeenCalled();
  expect(onPublished).not.toHaveBeenCalled();
});

test('a refused list save stops the private publish and preserves the exact recipients for retry', async () => {
  saveFriends.mockRejectedValueOnce(new Error('List write declined'));
  const { onPublished } = openComposer();
  typeStory();
  await audience('friends');
  toggle(/Sam/);
  fireEvent.click(button('Save and publish'));
  await screen.findByText('List write declined');
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByRole('switch', { name: /Sam/ })).toBeChecked();
  fireEvent.click(button('Save and publish'));
  await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
  expect(saveFriends.mock.calls).toEqual([[[sam]], [[sam]]]);
  expect(send.mock.calls[0][0].recipients).toEqual([sam]);
});
