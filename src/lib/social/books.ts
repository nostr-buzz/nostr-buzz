import type { NostrEvent } from '@nostrify/nostrify';

import { sanitizeUrl } from '@/lib/sanitize';

/** A book to read here, as a PDF or EPUB file. */
export const EBOOK = 33953;
/** What someone thought of a printed book, named by its ISBN. */
export const BOOK_REVIEW = 31985;

export interface BookFile { url: string; type: 'pdf' | 'epub'; hash?: string; size?: number; title: string }

export function bookFile(event: NostrEvent): BookFile | undefined {
  if (event.kind !== EBOOK) return;
  const tag = (name: string) => event.tags.find(([key, value]) => key === name && value)?.[1];
  const url = sanitizeUrl(tag('url'));
  const mime = tag('m')?.toLowerCase();
  const type = mime === 'application/pdf' || (!mime && /\.pdf(?:$|\?)/i.test(url ?? '')) ? 'pdf' : mime === 'application/epub+zip' || (!mime && /\.epub(?:$|\?)/i.test(url ?? '')) ? 'epub' : undefined;
  if (!url || !type) return;
  const hash = tag('x')?.toLowerCase();
  const size = Number(tag('size'));
  return { url, type, hash: hash && /^[0-9a-f]{64}$/.test(hash) ? hash : undefined, size: size > 0 ? size : undefined, title: tag('title')?.trim() || 'Book' };
}

/** An ISBN of 13 digits with a right check digit; one of 10 is turned into its longer form. */
export function readIsbn(value: string | undefined): string | undefined {
  const text = (value ?? '').replace(/^isbn:/i, '').replace(/[\s-]/g, '').toUpperCase();
  const check = (digits: string) => String((10 - [...digits].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 ? 3 : 1), 0) % 10) % 10);
  if (/^97[89]\d{10}$/.test(text)) return check(text.slice(0, 12)) === text[12] ? text : undefined;
  if (!/^\d{9}[\dX]$/.test(text)) return;
  const sum = [...text].reduce((total, digit, index) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - index), 0);
  return sum % 11 ? undefined : `978${text.slice(0, 9)}${check(`978${text.slice(0, 9)}`)}`;
}

export interface BookReview { isbn: string; stars?: number; text: string; warning?: string }

export function readReview(event: NostrEvent): BookReview | undefined {
  if (event.kind !== BOOK_REVIEW) return;
  const tag = (name: string) => event.tags.find(([key]) => key === name)?.[1];
  const isbn = tag('d')?.startsWith('isbn:') ? readIsbn(tag('d')) : undefined;
  if (!isbn) return;
  const rating = Number(tag('rating'));
  return { isbn, stars: tag('rating')?.trim() && rating >= 0 && rating <= 1 ? Math.round(rating * 10) / 2 : undefined, text: event.content.trim(), warning: tag('content-warning') };
}

export const bookRoute = (isbn: string): string => `/social/about/isbn/${isbn}`;
