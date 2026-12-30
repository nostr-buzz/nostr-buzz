import { nip19 } from 'nostr-tools';

import { mediaOf } from '@/lib/messageParts';
import { t } from '@/lib/i18n';
import type { ProfileField } from '@/lib/profileExtras';
import { sanitizeUrl } from '@/lib/sanitize';
import { isAddress } from '@/lib/social/addresses';

/**
 * The lines of a profile (`fields` in kind 0) that are more than text. What a line is, is read from
 * its label and value alone, the way Ditto writes them, so both apps show the same thing.
 */
export const FIELD_KINDS = ['music', 'photo', 'video', 'email', 'wallet', 'link', 'weather', 'text'] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
export type MediaFieldKind = Extract<FieldKind, 'music' | 'photo' | 'video'>;

const MARKS: Record<MediaFieldKind, string> = { music: '🎶', photo: '📸', video: '🎬' };
const MEDIA = { audio: 'music', image: 'photo', video: 'video' } as const;
export const isMediaField = (kind: FieldKind): kind is MediaFieldKind => Object.hasOwn(MARKS, kind);

const EMAIL = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}$/i;
const TICKER = /^\$[A-Z0-9]{2,10}$/;

/** The currencies on offer, and the payment type that knows each one's addresses. */
export const TICKERS: Record<string, { name: string; type: string }> = {
  BTC: { name: 'Bitcoin', type: 'bitcoin' },
  ETH: { name: 'Ethereum', type: 'ethereum' },
  XMR: { name: 'Monero', type: 'monero' },
  LTC: { name: 'Litecoin', type: 'litecoin' },
  BCH: { name: 'Bitcoin Cash', type: 'bitcoincash' },
  DOGE: { name: 'Dogecoin', type: 'dogecoin' },
  SOL: { name: 'Solana', type: 'solana' },
  TRX: { name: 'Tron', type: 'tron' },
  XNO: { name: 'Nano', type: 'nano' },
  ZEC: { name: 'Zcash', type: 'zcash' },
};

/** What a `$TICKER` line pays to. A Bitcoin line may also hold a silent payment address. */
export function walletType(label: string, address: string): string {
  const ticker = label.slice(1);
  if (ticker === 'BTC' && /^sp1/i.test(address)) return 'bip352';
  return Object.hasOwn(TICKERS, ticker) ? TICKERS[ticker].type : ticker.toLowerCase();
}
export const walletName = (label: string): string => Object.hasOwn(TICKERS, label.slice(1)) ? TICKERS[label.slice(1)].name : label.slice(1);

/** The key of a weather station, from its npub, a link to it, or hex. */
export function readStation(value: string): string | undefined {
  const text = value.trim();
  if (/^[0-9a-f]{64}$/.test(text)) return text;
  try {
    const decoded = nip19.decode(text.replace(/^nostr:/, ''));
    return decoded.type === 'npub' ? decoded.data : decoded.type === 'nprofile' || decoded.type === 'naddr' ? decoded.data.pubkey : undefined;
  } catch {
    return undefined;
  }
}

const markOf = (label: string) => (Object.keys(MARKS) as MediaFieldKind[]).find((kind) => label.startsWith(MARKS[kind]));

export function fieldKind({ label, value }: ProfileField): FieldKind {
  const url = sanitizeUrl(value);
  if (url) {
    const media = mediaOf(new URL(url).pathname);
    return markOf(label) ?? (media && media !== 'file' ? MEDIA[media] : /\.mpga$/i.test(new URL(url).pathname) ? 'music' : 'link');
  }
  if (TICKER.test(label) && !/\s/.test(value)) return 'wallet';
  if (/^e-?mail$/i.test(label) && EMAIL.test(value)) return 'email';
  if (/^weather$/i.test(label) && readStation(value)) return 'weather';
  return 'text';
}

/** What the person wrote themselves in the label of a photo, video or song. */
export function fieldTitle(label: string): string {
  const mark = markOf(label);
  return (mark ? label.slice(MARKS[mark].length) : label).replace(/^\uFE0F/, '').trim();
}

/** A line being edited. `title` is its label without what only marks its kind. */
export interface FieldDraft { id: number; kind: FieldKind; title: string; value: string; before?: ProfileField }

export function openField(field: ProfileField, id: number): FieldDraft {
  const kind = fieldKind(field);
  return { id, kind, title: isMediaField(kind) ? fieldTitle(field.label) : field.label, value: field.value, before: field };
}

const START_TITLE: Partial<Record<FieldKind, string>> = { email: 'Email', wallet: '$BTC', weather: 'Weather' };
export const newField = (kind: FieldKind, id: number, value = ''): FieldDraft => ({ id, kind, title: START_TITLE[kind] ?? '', value });

const withScheme = (value: string) => /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`;

/** The line as it is saved; undefined for one left empty. One that was not touched stays letter for letter. */
export function closeField(draft: FieldDraft): ProfileField | undefined {
  const { before, kind } = draft;
  const title = draft.title.trim();
  let value = draft.value.trim();
  if (before && openField(before, draft.id).title === title && before.value === value) return before;
  if (!value && (!title || kind !== 'text')) return undefined;
  if (isMediaField(kind)) return { label: MARKS[kind] + title, value };
  if (kind === 'link') {
    value = withScheme(value);
    return { label: title || (sanitizeUrl(value) ? new URL(value).hostname.replace(/^www\./, '') : ''), value };
  }
  if (kind === 'weather') {
    const station = readStation(value);
    if (station) value = nip19.npubEncode(station);
  }
  return { label: title, value };
}

/** Why a line can't be saved as it is. */
export function fieldProblem(draft: FieldDraft): string | undefined {
  const field = closeField(draft);
  if (!field || field === draft.before) return undefined;
  const { label, value } = field;
  switch (draft.kind) {
    case 'music': case 'photo': case 'video': return sanitizeUrl(value) ? undefined : t('Use a link that starts with https.');
    case 'link': return sanitizeUrl(value) && new URL(value).hostname.includes('.') ? undefined : t('Enter a link like yoursite.com');
    case 'email': return EMAIL.test(value) ? undefined : t('Use the form you@example.com');
    case 'wallet': return !/\s/.test(value) && isAddress(walletType(label, value), value) ? undefined : t('That address is not valid');
    case 'weather': return readStation(value) ? undefined : t('Use the npub of a weather station.');
    case 'text': return label && value ? undefined : t('Fill in both parts.');
  }
}
