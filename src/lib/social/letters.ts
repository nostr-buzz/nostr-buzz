import type { NostrEvent } from '@nostrify/nostrify';

import { sanitizeUrl } from '@/lib/sanitize';
import { readableOn } from '@/lib/social/themes';

/** A letter to one person: who and when is public, what it says is sealed (NIP-44). */
export const LETTER = 8211;
export const MAX_LETTER = 220;
export const MAX_STICKERS = 12;
/** Other apps may write longer ones. */
const MAX_READ = 3000;

/** The paper's edges: small signs around the card. */
export const FRAMES = {
  flowers: '🌸🌷🌼🌺', autumn: '🍁🍂🌰🍄', ocean: '🐚🌊🐠⭐', celestial: '⭐🌙✨🪐', hearts: '💕💗💖💘', garden: '🌿🌱🍀🌻', winter: '❄️⛄🌨️🎄', fruit: '🍓🍋🍒🍑', sparkle: '✨💫⭐🌟',
} as const;
export type Frame = keyof typeof FRAMES;
export const FRAME_IDS = Object.keys(FRAMES) as Frame[];

export const PAPERS = ['#FFF7E6', '#FFE4EC', '#E3F2FD', '#E6F6E9', '#EFE7FB', '#FFE9C7', '#F4F1EA', '#1F2A44'] as const;
export const FONTS = {
  plain: { send: undefined, style: undefined },
  hand: { send: 'Caveat, cursive', style: '"Caveat", "Segoe Print", "Bradley Hand", "Vazirmatn Variable", cursive' },
  book: { send: 'Georgia, serif', style: 'Georgia, "Times New Roman", "Vazirmatn Variable", serif' },
  typed: { send: 'Courier New, monospace', style: '"Courier New", ui-monospace, "Vazirmatn Variable", monospace' },
} as const;
export type Font = keyof typeof FONTS;

export interface Sticker { url?: string; emoji?: string; shortcode: string; x: number; y: number; rotation: number; scale: number }
export interface Letter { body: string; closing?: string; signature?: string; stickers: Sticker[]; color: string; emoji?: string; emblem?: boolean; font: Font; frame?: Frame }

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const emojiOf = (value: unknown) => typeof value === 'string' && value.length <= 16 && EMOJI.test(value) && !/[<>&\w]{2}/.test(value) ? value.trim() : undefined;
const text = (value: unknown, max: number) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;
const within = (value: unknown, low: number, high: number, usual: number) => typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : usual;
const record = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {};

const fontOf = (family: unknown): Font => typeof family !== 'string' ? 'plain' : /cursive|hand|script/i.test(family) ? 'hand' : /mono|courier/i.test(family) ? 'typed' : /(?<!sans-)serif|georgia/i.test(family) ? 'book' : 'plain';

/** What a letter says. It comes from a stranger: only known values reach styles, and drawn stickers (SVG) are left out. */
export function readLetter(json: string): Letter | undefined {
  let value: Record<string, unknown>;
  try { value = record(JSON.parse(json)); } catch { return; }
  const paper = record(value.stationery);
  const stickers = (Array.isArray(value.stickers) ? value.stickers : []).slice(0, 40).flatMap((item): Sticker[] => {
    const sticker = record(item);
    const url = sanitizeUrl(text(sticker.url, 2000));
    const emoji = emojiOf(sticker.emoji);
    if (!url && !emoji) return [];
    return [{ url, emoji, shortcode: text(sticker.shortcode, 60) ?? 'sticker', x: within(sticker.x, 0, 100, 50), y: within(sticker.y, 0, 100, 50), rotation: within(sticker.rotation, -180, 180, 0), scale: within(sticker.scale, 0.5, 4, 1) }];
  });
  const body = text(value.body, MAX_READ) ?? '';
  if (!body && !stickers.length) return;
  return {
    body, stickers, closing: text(value.closing, 100), signature: text(value.signature, 100),
    color: typeof paper.color === 'string' && /^#[0-9a-f]{6}$/i.test(paper.color) ? paper.color : PAPERS[0],
    emoji: emojiOf(paper.emoji), emblem: paper.emojiMode === 'emblem', font: fontOf(paper.fontFamily), frame: FRAME_IDS.find((id) => id === paper.frame),
  };
}

export function writeLetter({ body, closing, signature, stickers, color, emoji, emblem, font, frame }: Letter): string {
  return JSON.stringify({
    ...(body.trim() && { body: body.trim().slice(0, MAX_LETTER) }), ...(closing?.trim() && { closing: closing.trim() }), ...(signature?.trim() && { signature: signature.trim() }),
    ...(stickers.length && { stickers: stickers.map(({ url = '', emoji: sign, ...rest }) => ({ ...rest, url, ...(sign && { emoji: sign }) })) }),
    stationery: { color, ...(emoji && { emoji, emojiMode: emblem ? 'emblem' : 'tile' }), ...(FONTS[font].send && { fontFamily: FONTS[font].send }), ...(frame && { frame }) },
  });
}

export const inkOn = (color: string): string => readableOn(color);
export const letterTo = (event: Pick<NostrEvent, 'tags'>): string | undefined => event.tags.find(([name, value]) => name === 'p' && /^[0-9a-f]{64}$/.test(value ?? ''))?.[1];

/* Which letters were opened here. */
const STORE = 'nostr-buzz:letters-read';
export function openedLetters(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
const listeners = new Set<() => void>();
export const onLetterOpened = (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); };
export const openedKey = (): string => { try { return localStorage.getItem(STORE) ?? ''; } catch { return ''; } };
export function markOpened(id: string): void {
  const known = openedLetters();
  if (known.includes(id)) return;
  try { localStorage.setItem(STORE, JSON.stringify([...known, id].slice(-1000))); } catch { /* Shown as new again. */ }
  listeners.forEach((listener) => listener());
}
