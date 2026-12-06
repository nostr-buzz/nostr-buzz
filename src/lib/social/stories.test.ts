import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { describe, expect, it } from 'vitest';

import { createRumor } from '@/lib/dm/nip17';
import { highlightSlides, highlightTemplate, latestCoordinates, orderStorySlides, parseStory, STORY, STORY_HIGHLIGHT,
  STORY_LIFETIME, STORY_SEQUENCE, storyFilters, storyTemplate, undeletedHighlights, validateStoryDraft } from './stories';

const now = 1_800_000_000;
const alice = generateSecretKey(), bob = generateSecretKey();
const pubkey = getPublicKey(alice);
const text = { text: 'Hello ☀️', background: '#312e81' };
const first = finalizeEvent(storyTemplate(text, now), alice);
const second = finalizeEvent(storyTemplate({ text: 'Again', hours: 6 }, now + 1), alice);
const third = finalizeEvent(storyTemplate({ text: 'Later' }, now + 2), alice);
const other = finalizeEvent(storyTemplate(text, now), bob);

describe('draft NIP-79 stories', () => {
  it('encodes a regular text slide with independently expiring identity, including repeated text in the same second', () => {
    expect(first.kind).toBe(STORY);
    expect(finalizeEvent(storyTemplate(text, now), alice).id).not.toBe(first.id);
    expect(parseStory(first, now)).toMatchObject({ id: first.id, text: text.text, background: text.background,
      createdAt: now, expiresAt: now + STORY_LIFETIME, private: false });
    expect(parseStory(second, now + 21_600)?.text).toBe('Again');
    expect(parseStory(second, now + 21_601)).toBeUndefined();
    expect(parseStory(first, now - 1)).toBeUndefined();
    expect(parseStory(first, now + STORY_LIFETIME)).toBeUndefined();
    expect(parseStory(first, now + STORY_LIFETIME, 'highlight')?.id).toBe(first.id);
  });

  it('parses a typed NIP-92 descriptor even when a URL has no extension, and only accepts finite filter values', () => {
    const file = new File(['bytes'], 'photo.png', { type: 'image/png' });
    const blob = 'https://media.example/opaque';
    const event = finalizeEvent(storyTemplate({ file, text: 'Morning', filter: 'mono' }, now,
      [['url', blob], ['m', 'application/octet-stream'], ['dim', '1080x1920']]), alice);
    expect(parseStory(event, now)).toMatchObject({ caption: 'Morning', filter: 'mono', media: { mime: file.type, url: blob, type: 'image' } });
    const changed = { ...event, tags: event.tags.map(tag => tag[0] === 'filter' ? ['filter', 'url(https://bad.example)'] : tag) };
    expect(parseStory(changed, now)?.filter).toBeUndefined();
    for (const url of ['http://media.example/photo.png', 'javascript:alert(1)', 'https://user:pass@media.example/photo.png'])
      expect(() => storyTemplate({ file, text: '' }, now, [['url', url]])).toThrow();
    expect(() => validateStoryDraft({ text: '', file: new File(['x'], 'x.svg', { type: 'image/svg+xml' }) })).toThrow();
    expect(() => validateStoryDraft({ text: '', file: new File([], 'x.png', { type: 'image/png' }) })).toThrow();
    expect(() => validateStoryDraft({ text: ' ', hours: 24 })).toThrow();
    expect(() => validateStoryDraft({ text: 'hello', hours: 48 })).toThrow();
  });

  it.each([undefined, '0', 'tomorrow', '1800086401', '1800000000', '-500', 'Infinity'])(
    'rejects absent, invalid or unbounded expiration %s', expiry => {
      const tags = first.tags.filter(tag => tag[0] !== 'expiration');
      if (expiry) tags.push(['expiration', expiry]);
      expect(parseStory({ ...first, tags }, now)).toBeUndefined();
    });

  it('rejects ambiguous expiry and keeps restricted metadata out of public surfaces', () => {
    expect(parseStory({ ...first, tags: [...first.tags, ['expiration', String(now + 60)]] }, now)).toBeUndefined();
    const restricted = createRumor({ ...storyTemplate({ ...text, recipients: [getPublicKey(bob)] }, now), pubkey });
    expect(parseStory(restricted, now)).toBeUndefined();
    expect(parseStory(restricted, now, 'highlight')).toBeUndefined();
    expect(parseStory(restricted, now, 'private')).toMatchObject({ private: true, event: undefined });
    expect(parseStory(first, now, 'private')).toBeUndefined();
    expect(parseStory({ ...first, tags: [...first.tags, ['decryption-key', 'f'.repeat(64)]] }, now)).toBeUndefined();
    const unsafeColors = { ...first, tags: first.tags.map(tag => tag[0] === 'bg' ? ['bg', 'url(invalid)'] : tag) };
    expect(parseStory(unsafeColors, now)?.background).toBeUndefined();
  });

  it('groups author-owned slides, honors sequence positions, and keeps concurrent unlisted slides', () => {
    const slides = [third, second, other, first].map(event => parseStory(event, now + 3)!);
    const tags = [['d', 'album'], ['expiration', String(now + 500)], ['e', first.id, '', '1'], ['e', second.id, '', '0'],
      ['e', other.id, '', '2'], ['e', first.id, '', '3'], ['e', '0'.repeat(64), '', '4']];
    const manifest = finalizeEvent({ kind: STORY_SEQUENCE, content: '', created_at: now + 3, tags }, alice);
    const older = finalizeEvent({ kind: STORY_SEQUENCE, content: '', created_at: now, tags: tags.slice(0, 3) }, alice);
    const rows = orderStorySlides([...slides, slides[0]], [older, manifest], now + 4);
    expect(rows.filter(slide => slide.pubkey === pubkey).map(slide => slide.id)).toEqual([second.id, first.id, third.id]);
    expect(rows.filter(slide => slide.pubkey !== pubkey).map(slide => slide.id)).toEqual([other.id]);
    expect(orderStorySlides(slides, [manifest], now + 500).filter(slide => slide.pubkey === pubkey).map(slide => slide.id))
      .toEqual([first.id, second.id, third.id]);
    const tied = finalizeEvent({ kind: STORY_SEQUENCE, content: 'title', created_at: now + 3, tags }, alice);
    expect(latestCoordinates([tied, manifest, older], STORY_SEQUENCE).map(event => event.id)).toEqual([[manifest.id, tied.id].sort()[0]]);
  });

  it('never makes an unscoped relay discovery request for empty follows or duplicate authors', () => {
    expect(storyFilters([], now)).toEqual([]);
    expect(storyFilters(['bad', pubkey, pubkey], now)).toEqual([{ kinds: [STORY, STORY_SEQUENCE], authors: [pubkey], since: now, limit: 512 }]);
  });

  it('preserves an independently verifiable public highlight past expiry and respects its empty replacement', () => {
    const slide = parseStory(first, now)!;
    const highlight = finalizeEvent(highlightTemplate(slide, false, now + 10), alice);
    const later = now + STORY_LIFETIME + 1;
    expect(highlightSlides([highlight], [], pubkey, later).map(s => s.id)).toEqual([first.id]);
    expect(highlightSlides([highlight], [], getPublicKey(bob), later)).toEqual([]);
    const rewritten = finalizeEvent(highlightTemplate(slide, true, later), alice);
    expect(highlightSlides([rewritten, highlight], [], pubkey, later)).toEqual([]);
    const pointer = finalizeEvent({ kind: STORY_HIGHLIGHT, content: '', tags: [['d', 'pointers'], ['e', first.id]], created_at: now }, alice);
    expect(highlightSlides([pointer], [first], pubkey, later).map(s => s.id)).toEqual([first.id]);
    expect(highlightSlides([pointer], [], pubkey, later)).toEqual([]);
    for (const forged of [{ ...first, content: 'Changed' }, { ...other, id: first.id }, { ...first, sig: '0'.repeat(128) }]) {
      const bad = { ...pointer, tags: [...pointer.tags, ['story', JSON.stringify(forged)]] };
      expect(highlightSlides([bad], [], pubkey, later)).toEqual([]);
    }
  });

  it('honors a highlight coordinate deletion only through the deleting author’s timestamp', () => {
    const pin = finalizeEvent(highlightTemplate(parseStory(first, now)!, false, now), alice);
    const deletion = { kind: 5, content: '', created_at: now, tags: [['a', STORY_HIGHLIGHT + ':' + pubkey + ':story-' + first.id]] };
    expect(undeletedHighlights([pin], [finalizeEvent(deletion, bob)])).toEqual([pin]);
    expect(undeletedHighlights([pin], [finalizeEvent(deletion, alice)])).toEqual([]);
    const newer = finalizeEvent({ ...pin, created_at: now + 1 }, alice);
    expect(undeletedHighlights([newer], [finalizeEvent(deletion, alice)])).toEqual([newer]);
  });
});
