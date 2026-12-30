/**
 * The Library: kinds that are things rather than posts (code, wiki pages, podcasts, apps, ...).
 * Each kind says here how its event reads; one card draws them all (`KindCard`).
 */
import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { formatBytes } from '@/lib/format';
import { decodeGeohash, type LatLon, osmLink } from '@/lib/geohash';
import { locale, t, tf } from '@/lib/i18n';
import { profilePath } from '@/lib/profilePath';
import { normalizeSecureRelayUrl, sanitizeUrl } from '@/lib/sanitize';
import { BOOK_REVIEW, bookFile, bookRoute, EBOOK, readReview } from '@/lib/social/books';
import { LOVE_LIST, TOP_PEOPLE } from '@/lib/social/closePeople';
import { COLOR_MOMENT, readColorMoment } from '@/lib/social/colorMoment';
import { isSealedObject, OBJECT_3D, readObject } from '@/lib/social/object3d';
import { OCARINA, readSong } from '@/lib/social/ocarina';
import { QUIZ, QUIZ_RESULT, readQuiz, readResult } from '@/lib/social/quiz';
import { sensorLabel, WEATHER_STATION } from '@/lib/social/weather';
import { isWebxdc, WEBXDC_MIME, webxdcOf } from '@/lib/social/webxdc';
import { readTheme, THEME_DEFINITION } from '@/lib/social/themes';

export const REPO = 30617;
export const PATCH = 1617;
export const PULL_REQUEST = 1618;
export const PULL_UPDATE = 1619;
export const ISSUE = 1621;
export const STATUS_KINDS = [1630, 1631, 1632, 1633];
export const SNIPPET = 1337;
export const WIKI = 30818;
export const WIKI_REDIRECT = 30819;
export const WIKI_MERGE = 818;
export const PODCAST = 10154;
export const PODCAST_AUTHOR = 10164;
export const EPISODE = 54;
/** A song, and a list of songs: a playlist, or an album when it has the topic `album`. */
export const MUSIC_TRACK = 36787;
export const PLAYLIST = 34139;
export const APP = 32267;
export const APP_RELEASE = 30063;
export const APP_ASSET = 3063;
export const APP_SET = 30267;
export const TORRENT = 2003;
export const TORRENT_COMMENT = 2004;
export const ROOT_SITE = 15128;
export const NAMED_SITE = 35128;
export const SITE_SNAPSHOT = 5128;
export const WEB_BOOKMARK = 39701;
export const GEOCACHE = 37516;
export const GEOCACHE_FOUND = 7516;
export const GEOCACHE_PROOF = 7517;
export const GEOCACHE_LIST = 37517;
export const TRADE = 38383;
export const CASHU_MINT = 38172;
export const FEDIMINT = 38173;
export const MINT_REVIEW = 38000;
export const RELAY_CHECK = 30166;
export const RELAY_MONITOR = 10166;
export const CHESS_GAME = 64;
/** A slash command some app listens for (NIP-CD). */
export const COMMAND = 31992;
export const STALL = 30017;
export const STALL_PRODUCT = 30018;

/** A shared file (NIP-94). */
const FILE_KIND = 1063;

const HEX64 = /^[0-9a-f]{64}$/;

export interface CardFact { label: string; value: string; to?: string }
export interface CardLink { label: string; href: string }

export interface LibraryCard {
  /** What it is: "Repository", "Wiki page". */
  type: string;
  title: string;
  summary?: string;
  image?: string;
  /** Open, Merged, Closed, ... */
  status?: string;
  facts: CardFact[];
  links: CardLink[];
  /** Values to copy, such as a clone address. */
  copies: { label: string; value: string }[];
  topics: string[];
  code?: { text: string; language?: string; name?: string };
  pgn?: string;
  /** Markdown, shown in full on the item's own page only. */
  body?: string;
  files?: { name: string; size?: number }[];
  /** Other things it lists, as page addresses in this app. */
  items?: { label: string; to: string }[];
  /** Kept hidden until asked for. */
  hint?: string;
  place?: LatLon;
}

export interface LibrarySection {
  id: string;
  label: string;
  /** The kinds its list asks for. */
  kinds: number[];
  /** Relays that keep these, besides the reader's own. */
  relays: string[];
  /** A tag its events must have, asked of the relay. */
  only?: { '#m': string[] };
  /** How many to ask for, where most are left out. */
  limit?: number;
  /** Leaves out what is over, spent or broken. */
  keep?: (event: NostrEvent) => boolean;
  /** One entry per thing rather than per event. */
  key?: (event: NostrEvent) => string;
}

export const tagOf = (event: Pick<NostrEvent, 'tags'>, name: string): string | undefined => event.tags.find(([key, value]) => key === name && value)?.[1];
export const tagsOf = (event: Pick<NostrEvent, 'tags'>, name: string): string[] => event.tags.filter(([key, value]) => key === name && value).map(([, value]) => value);
/** Every value of a tag that holds several, such as `clone`. */
const listOf = (event: NostrEvent, name: string): string[] => event.tags.filter(([key]) => key === name).flatMap(([, ...values]) => values).filter(Boolean);

export const isAddressable = (kind: number): boolean => kind >= 30000 && kind < 40000;
export const isReplaceable = (kind: number): boolean => kind >= 10000 && kind < 20000;

export function addressOf(event: Pick<NostrEvent, 'kind' | 'pubkey' | 'tags'>): string | undefined {
  if (isAddressable(event.kind)) return `${event.kind}:${event.pubkey}:${tagOf(event, 'd') ?? ''}`;
  return isReplaceable(event.kind) ? `${event.kind}:${event.pubkey}:` : undefined;
}

export interface Address { kind: number; pubkey: string; identifier: string }

export function parseAddress(value: string | undefined): Address | undefined {
  const match = /^(\d{1,5}):([0-9a-f]{64}):([\s\S]*)$/.exec(value ?? '');
  return match ? { kind: Number(match[1]), pubkey: match[2], identifier: match[3] } : undefined;
}

export const addressRoute = ({ kind, pubkey, identifier }: Address): string => `/${nip19.naddrEncode({ kind, pubkey, identifier })}`;

/** Relays known to keep a kind, besides the reader's own. */
export function relaysForKind(kind: number): string[] {
  if (kind === THEME_DEFINITION) return ['wss://relay.ditto.pub/'];
  return librarySections().find((section) => section.kinds.includes(kind))?.relays ?? [];
}

/** The page of one item. */
export function itemRoute(event: NostrEvent): string {
  return isAddressable(event.kind) || isReplaceable(event.kind)
    ? addressRoute({ kind: event.kind, pubkey: event.pubkey, identifier: tagOf(event, 'd') ?? '' })
    : `/${nip19.neventEncode({ id: event.id, author: event.pubkey, kind: event.kind })}`;
}

/** Wiki page names (NIP-54): lowercase, spaces to `-`, no punctuation, every script kept. */
export function wikiName(value: string): string {
  return value.normalize('NFC').toLowerCase().trim().replace(/\s+/gu, '-').replace(/[^\p{L}\p{M}\p{N}-]/gu, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

export const wikiRoute = (name: string): string => `/social/library/wiki?q=${encodeURIComponent(wikiName(name))}`;

/**
 * Wiki text as Markdown: `[name][]` with no such reference is a link to the page of that name.
 * Code stays as written.
 */
export function wikiMarkdown(content: string): string {
  const defined = new Set([...content.matchAll(/^\s{0,3}\[([^\]\n]+)\]:/gm)].map(([, name]) => name.toLowerCase()));
  const link = (label: string, target: string) => {
    const name = wikiName(target);
    return name ? `[${label}](wiki:${encodeURIComponent(name).replace(/[()]/g, '')})` : label;
  };
  return content.split(/(```[\s\S]*?```|`[^`\n]*`)/g).map((part, index) => index % 2 ? part : part
    .replace(/\[([^\]\n]+)\]\[([^\]\n]*)\]/g, (raw, label: string, target: string) => defined.has((target || label).toLowerCase()) ? raw : link(label, target || label))
    .replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, target: string, label?: string) => link(label ?? target, target))).join('');
}

const number = (value: number, digits = 2) => new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(value);
const host = (href: string) => new URL(href).host.replace(/^www\./, '');
const short = (hash: string) => hash.slice(0, 10);

function linksOf(urls: (string | undefined)[], label?: string): CardLink[] {
  return [...new Set(urls.map((url) => sanitizeUrl(url)).filter((url) => url !== undefined))].slice(0, 6)
    .map((href) => ({ href, label: label ?? host(href) }));
}

function readJson(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
const textIn = (data: Record<string, unknown>, key: string): string | undefined => typeof data[key] === 'string' && data[key].trim() ? data[key].trim() : undefined;

/** Base 36 without padding surprises: always 50 characters for 32 bytes (NIP-5A). */
export function base36(hex: string): string {
  return BigInt(`0x${hex}`).toString(36).padStart(50, '0');
}

/** Where a site made of Nostr events opens (NIP-5A), on a public server for them. */
export function siteUrl(event: NostrEvent): string | undefined {
  const name = tagOf(event, 'd') ?? '';
  if (event.kind === ROOT_SITE) return `https://${nip19.npubEncode(event.pubkey)}.nsite.lol/`;
  if (event.kind === SITE_SNAPSHOT) return `https://v${base36(event.id)}.nsite.lol/`;
  return /^[a-z0-9-]{0,12}[a-z0-9]$/.test(name) ? `https://${base36(event.pubkey)}${name}.nsite.lol/` : undefined;
}

/** Whether an address is on the open internet: not a name or number inside someone's own network. */
function onInternet(value: string | undefined): boolean {
  try {
    const name = new URL(value ?? '').hostname;
    return name.includes('.') && !/^[\d.]+$/.test(name) && !name.startsWith('[') && !/\.(?:local|localhost|internal|lan|home|test)$/.test(name);
  } catch {
    return false;
  }
}

/** A bookmarked page's address: the `d` tag leaves `https://` out (NIP-B0). */
export function bookmarkUrl(event: NostrEvent): string | undefined {
  const value = tagOf(event, 'd') ?? '';
  return sanitizeUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
}

/** The magnet link a torrent event describes (NIP-35); nothing from the event is taken unescaped. */
export function magnetLink(event: NostrEvent): string | undefined {
  const hash = tagOf(event, 'x')?.toLowerCase();
  if (!hash || !/^(?:[0-9a-f]{40}|[a-z2-7]{32})$/.test(hash)) return undefined;
  const trackers = tagsOf(event, 'tracker').filter((url) => /^(?:udp|https?|wss):\/\/[^\s]+$/i.test(url)).slice(0, 20);
  return `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(tagOf(event, 'title') ?? '')}${trackers.map((url) => `&tr=${encodeURIComponent(url)}`).join('')}`;
}

/** The relay a monitor's report is about (NIP-66). */
export const checkedRelay = (event: NostrEvent): string | undefined => normalizeSecureRelayUrl(tagOf(event, 'd') ?? '');

const placeOf = (event: NostrEvent): LatLon | undefined => {
  const longest = tagsOf(event, 'g').sort((a, b) => b.length - a.length)[0];
  return longest ? decodeGeohash(longest) : undefined;
};

const expired = (event: NostrEvent): boolean => {
  const now = Date.now() / 1000;
  return [tagOf(event, 'expiration'), tagOf(event, 'expires_at')].some((value) => value !== undefined && Number(value) > 0 && Number(value) < now);
};

const STATUS: Record<number, () => string> = { 1630: () => t('Open'), 1631: () => t('Done'), 1632: () => t('Closed'), 1633: () => t('Draft') };
export const statusLabel = (kind: number): string => STATUS[kind]?.() ?? t('Open');

const CACHE_SIZES: Record<string, () => string> = { micro: () => t('Micro'), small: () => t('Small'), regular: () => t('Medium'), large: () => t('Large'), other: () => t('Other') };

function card(type: string, title: string | undefined, more: Partial<LibraryCard> = {}): LibraryCard {
  return { type, title: title?.trim() || type, facts: [], links: [], copies: [], topics: [], ...more };
}

const topicsOf = (event: NostrEvent, skip: string[] = []) => [...new Set(tagsOf(event, 't').map((topic) => topic.toLowerCase()))].filter((topic) => topic.length < 40 && !skip.includes(topic)).slice(0, 8);

function repoFact(event: NostrEvent): CardFact[] {
  const address = parseAddress(tagsOf(event, 'a').find((value) => value.startsWith(`${REPO}:`)));
  return address ? [{ label: t('Repository'), value: address.identifier, to: addressRoute(address) }] : [];
}

/** The title of a patch: the subject line of `git format-patch`. */
function patchTitle(content: string): string | undefined {
  return /^Subject:\s*(?:\[[^\]]*\]\s*)?(.+(?:\n[ \t].+)*)/m.exec(content)?.[1].replace(/\s*\n\s+/g, ' ');
}

function parseProduct(event: NostrEvent): LibraryCard {
  const data = readJson(event.content);
  const images = Array.isArray(data.images) ? data.images.filter((url): url is string => typeof url === 'string') : [];
  const price = Number(data.price);
  const quantity = typeof data.quantity === 'number' ? data.quantity : undefined;
  const specs = Array.isArray(data.specs) ? data.specs.filter((spec): spec is [string, string] => Array.isArray(spec) && typeof spec[0] === 'string' && typeof spec[1] === 'string') : [];
  return card(t('Product'), textIn(data, 'name'), {
    summary: textIn(data, 'description'),
    image: sanitizeUrl(images[0]),
    facts: [
      ...(Number.isFinite(price) && data.price !== undefined ? [{ label: t('Price'), value: `${number(price)} ${textIn(data, 'currency') ?? ''}`.trim() }] : []),
      ...(quantity !== undefined && quantity !== null ? [{ label: t('In stock'), value: number(quantity) }] : []),
      ...specs.slice(0, 6).map(([label, value]) => ({ label, value })),
      ...(textIn(data, 'stall_id') ? [{ label: t('Shop'), value: t('Open'), to: addressRoute({ kind: STALL, pubkey: event.pubkey, identifier: textIn(data, 'stall_id')! }) }] : []),
    ],
    topics: topicsOf(event),
  });
}

function parseMint(event: NostrEvent): LibraryCard {
  const data = readJson(event.content);
  const urls = tagsOf(event, 'u');
  const cashu = event.kind === CASHU_MINT;
  const link = cashu ? sanitizeUrl(urls[0]) : undefined;
  return card(cashu ? t('Cashu mint') : t('Fedimint'), textIn(data, 'name') ?? (link ? host(link) : tagOf(event, 'd')?.slice(0, 16)), {
    summary: textIn(data, 'about') ?? textIn(data, 'description'),
    image: sanitizeUrl(textIn(data, 'picture')),
    facts: [
      ...(tagOf(event, 'n') ? [{ label: t('Network'), value: tagOf(event, 'n')! }] : []),
      ...(tagOf(event, 'nuts') ? [{ label: 'NUTs', value: tagOf(event, 'nuts')! }] : []),
      ...(tagOf(event, 'modules') ? [{ label: t('Modules'), value: tagOf(event, 'modules')! }] : []),
    ],
    links: link ? linksOf([link]) : [],
    copies: urls.slice(0, 3).map((value) => ({ label: cashu ? t('Mint address') : t('Invite code'), value })),
  });
}

function parseTrade(event: NostrEvent): LibraryCard {
  const sell = tagOf(event, 'k') === 'sell';
  const amount = listOf(event, 'fa').map(Number).filter(Number.isFinite).map((value) => number(value)).join(' - ');
  const sats = Number(tagOf(event, 'amt'));
  const premium = Number(tagOf(event, 'premium'));
  const currency = tagOf(event, 'f') ?? '';
  const states: Record<string, () => string> = { pending: () => t('Open'), canceled: () => t('Cancelled'), 'in-progress': () => t('In progress'), success: () => t('Done'), expired: () => t('Ended') };
  const state = tagOf(event, 's') ?? '';
  return card(t('Bitcoin trade'), sell ? tf('Sells bitcoin for {amount} {currency}', { amount, currency }) : tf('Buys bitcoin for {amount} {currency}', { amount, currency }), {
    status: expired(event) ? t('Ended') : states[state]?.(),
    facts: [
      ...(sats > 0 ? [{ label: t('Amount'), value: tf('{n} sats', { n: number(sats) }) }] : []),
      ...(listOf(event, 'pm').length ? [{ label: t('Payment'), value: listOf(event, 'pm').join(', ') }] : []),
      ...(Number.isFinite(premium) && tagOf(event, 'premium') ? [{ label: t('Premium'), value: `${number(premium)}%` }] : []),
      ...(tagOf(event, 'layer') ? [{ label: t('Layer'), value: tagOf(event, 'layer')! }] : []),
      ...(tagOf(event, 'network') && tagOf(event, 'network') !== 'mainnet' ? [{ label: t('Network'), value: tagOf(event, 'network')! }] : []),
      ...(tagOf(event, 'name') ? [{ label: t('Name'), value: tagOf(event, 'name')! }] : []),
      ...(Number(tagOf(event, 'bond')) > 0 ? [{ label: t('Deposit'), value: tagOf(event, 'bond')! }] : []),
      ...(tagOf(event, 'y') ? [{ label: t('Platform'), value: tagOf(event, 'y')! }] : []),
    ],
    links: linksOf([tagOf(event, 'source')], t('Take this offer')),
    place: placeOf(event),
  });
}

const PARSERS: Record<number, (event: NostrEvent) => LibraryCard> = {
  [REPO]: (event) => card(t('Repository'), tagOf(event, 'name') ?? tagOf(event, 'd'), {
    summary: tagOf(event, 'description'),
    links: linksOf(listOf(event, 'web')),
    copies: [
      ...listOf(event, 'clone').slice(0, 3).map((value) => ({ label: t('Clone'), value: `git clone ${value}` })),
      { label: 'Nostr', value: `nostr://${nip19.npubEncode(event.pubkey)}/${encodeURIComponent(tagOf(event, 'd') ?? '')}` },
    ],
    topics: topicsOf(event, ['personal-fork']),
  }),
  [ISSUE]: (event) => card(t('Issue'), tagOf(event, 'subject') ?? event.content.split('\n')[0].slice(0, 120), { body: event.content, summary: event.content.slice(0, 280), facts: repoFact(event), topics: topicsOf(event) }),
  [PATCH]: (event) => card(t('Patch'), patchTitle(event.content), {
    facts: [...repoFact(event), ...(tagOf(event, 'commit') ? [{ label: t('Commit'), value: short(tagOf(event, 'commit')!) }] : [])],
    code: { text: event.content, language: 'diff', name: `${short(event.id)}.patch` },
    topics: topicsOf(event, ['root', 'root-revision', 'revision-root']),
  }),
  [PULL_REQUEST]: (event) => card(t('Pull request'), tagOf(event, 'subject'), {
    body: event.content,
    summary: event.content.slice(0, 280),
    facts: [
      ...repoFact(event),
      ...(tagOf(event, 'branch-name') ? [{ label: t('Branch'), value: tagOf(event, 'branch-name')! }] : []),
      ...(tagOf(event, 'c') ? [{ label: t('Commit'), value: short(tagOf(event, 'c')!) }] : []),
    ],
    copies: listOf(event, 'clone').slice(0, 2).map((value) => ({ label: t('Fetch'), value: `git fetch ${value} ${tagOf(event, 'c') ?? ''}`.trim() })),
    topics: topicsOf(event),
  }),
  [SNIPPET]: (event) => card(t('Code snippet'), tagOf(event, 'name') ?? tagOf(event, 'l') ?? undefined, {
    summary: tagOf(event, 'description'),
    code: { text: event.content, language: tagOf(event, 'l') ?? tagOf(event, 'extension'), name: tagOf(event, 'name') ?? `snippet.${tagOf(event, 'extension') ?? 'txt'}` },
    facts: [
      ...(tagOf(event, 'l') ? [{ label: t('Language'), value: tagOf(event, 'l')! }] : []),
      ...(tagOf(event, 'runtime') ? [{ label: t('Runs on'), value: tagOf(event, 'runtime')! }] : []),
      ...(tagOf(event, 'license') ? [{ label: t('License'), value: tagsOf(event, 'license').join(', ') }] : []),
      ...(tagOf(event, 'dep') ? [{ label: t('Needs'), value: tagsOf(event, 'dep').join(', ') }] : []),
      ...(parseAddress(tagOf(event, 'repo')) ? [{ label: t('Repository'), value: parseAddress(tagOf(event, 'repo'))!.identifier, to: addressRoute(parseAddress(tagOf(event, 'repo'))!) }] : []),
    ],
    links: linksOf([tagOf(event, 'repo')]),
    topics: topicsOf(event),
  }),
  [WIKI]: (event) => {
    const fork = parseAddress(event.tags.find(([name, , , marker]) => name === 'a' && marker === 'fork')?.[1]);
    const better = parseAddress(event.tags.find(([name, , , marker]) => name === 'a' && marker === 'defer')?.[1]);
    return card(t('Wiki page'), tagOf(event, 'title') ?? tagOf(event, 'd'), {
      summary: tagOf(event, 'summary') ?? event.content.replace(/[#*_`[\]>]|\(\w+:[^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220),
      body: wikiMarkdown(event.content),
      facts: [
        ...(better ? [{ label: t('Better version'), value: better.identifier, to: addressRoute(better) }] : []),
        ...(fork ? [{ label: t('Based on'), value: fork.identifier, to: addressRoute(fork) }] : []),
      ],
    });
  },
  [WIKI_REDIRECT]: (event) => {
    const target = parseAddress(tagOf(event, 'a'));
    return card(t('Wiki page'), tagOf(event, 'd'), { facts: target ? [{ label: t('See'), value: target.identifier, to: addressRoute(target) }] : [] });
  },
  [WIKI_MERGE]: (event) => {
    const page = parseAddress(tagOf(event, 'a'));
    const source = event.tags.find(([name, id, , marker]) => name === 'e' && HEX64.test(id ?? '') && marker === 'source')?.[1];
    return card(t('Suggested edit'), page?.identifier, {
      summary: event.content,
      facts: page ? [{ label: t('Wiki page'), value: page.identifier, to: addressRoute(page) }] : [],
      items: source ? [{ label: t('Show the new version'), to: `/${nip19.neventEncode({ id: source, kind: WIKI })}` }] : [],
    });
  },
  [PODCAST]: (event) => card(t('Podcast'), tagOf(event, 'title'), { summary: tagOf(event, 'description'), image: sanitizeUrl(tagOf(event, 'image')), links: linksOf(tagsOf(event, 'website')) }),
  [EPISODE]: (event) => card(t('Podcast episode'), tagOf(event, 'title'), {
    summary: tagOf(event, 'description'), image: sanitizeUrl(tagOf(event, 'image')), body: event.content,
    topics: topicsOf(event),
  }),
  [MUSIC_TRACK]: (event) => card(t('Song'), tagOf(event, 'title'), {
    summary: tagOf(event, 'artist'), image: sanitizeUrl(tagOf(event, 'image')), body: event.content,
    status: tagOf(event, 'explicit') === 'true' ? t('Explicit') : event.tags.some(([name, value]) => /^ai[_-]generated$/.test(name) && value === 'true') ? t('Made with AI') : undefined,
    facts: [
      ...(tagOf(event, 'album') ? [{ label: t('Album'), value: tagOf(event, 'album')! }] : []),
      ...(tagOf(event, 'released') ? [{ label: t('Released'), value: tagOf(event, 'released')!.slice(0, 10) }] : []),
      ...(tagOf(event, 'license') ? [{ label: t('License'), value: tagOf(event, 'license')! }] : []),
    ],
    topics: topicsOf(event, ['music']),
  }),
  [PLAYLIST]: (event) => card(tagsOf(event, 't').some((topic) => topic.toLowerCase() === 'album') ? t('Album') : t('Playlist'), tagOf(event, 'title'), {
    summary: tagOf(event, 'description') ?? event.content.slice(0, 280), image: sanitizeUrl(tagOf(event, 'image')),
    facts: [
      { label: t('Songs'), value: new Intl.NumberFormat(locale()).format(new Set(tagsOf(event, 'a').filter((value) => value.startsWith(`${MUSIC_TRACK}:`))).size) },
      ...(tagOf(event, 'released') ? [{ label: t('Released'), value: tagOf(event, 'released')!.slice(0, 10) }] : []),
      ...(tagOf(event, 'label') ? [{ label: t('Label'), value: tagOf(event, 'label')! }] : []),
    ],
    topics: topicsOf(event, ['album', 'playlist', 'music']),
  }),
  [COLOR_MOMENT]: (event) => card(t('Color moment'), readColorMoment(event)?.name, { summary: event.content.trim().slice(0, 16) }),
  // A song that can be played shows its own card.
  [OCARINA]: (event) => {
    const song = readSong(event);
    return card(t('Ocarina song'), song?.title, song ? {} : { summary: t("This song can't be played.") });
  },
  [OBJECT_3D]: (event) => {
    const object = readObject(event);
    const original = parseAddress(tagsOf(event, 'q').find((value) => value.startsWith(`${OBJECT_3D}:`)));
    return card(t('3D object'), object?.name || tagOf(event, 'name'), {
      ...(object ? {} : isSealedObject(event) ? { status: t('Locked'), summary: event.content.trim().slice(0, 280) } : { summary: t("This object can't be shown.") }),
      facts: object ? [
        ...(object.points.length ? [{ label: t('Vertices'), value: number(object.points.length / 3) }] : []),
        ...(object.faces.length ? [{ label: t('Faces'), value: number(object.faces.length / 3) }] : []),
        ...(object.parts.length ? [{ label: t('Parts'), value: number(object.parts.length) }] : []),
      ] : [],
      items: original ? [{ label: t('Made from this object'), to: addressRoute(original) }] : [],
    });
  },
  [TOP_PEOPLE]: () => card(t('Top 8'), undefined),
  [LOVE_LIST]: () => card(t('Loved ones'), undefined),
  [QUIZ]: (event) => {
    const quiz = readQuiz(event);
    return card(t('Quiz'), quiz?.title ?? tagOf(event, 'title'), {
      summary: tagOf(event, 'summary') ?? event.content.slice(0, 280), image: sanitizeUrl(tagOf(event, 'image')),
      facts: quiz ? [{ label: t('Questions'), value: number(quiz.questions.length) }] : [], topics: topicsOf(event),
    });
  },
  [QUIZ_RESULT]: (event) => card(t('Quiz result'), readResult(event)?.outcomes.map(({ label }) => label).join(', ')),
  [EBOOK]: (event) => {
    const file = bookFile(event);
    return card(t('Book'), tagOf(event, 'title'), {
      summary: tagOf(event, 'summary') ?? event.content.slice(0, 280), image: sanitizeUrl(tagOf(event, 'image')), body: event.content,
      facts: [
        ...(file ? [{ label: t('Format'), value: file.type.toUpperCase() }] : []), ...(file?.size ? [{ label: t('Size'), value: formatBytes(file.size) }] : []),
        ...(tagOf(event, 'l') ? [{ label: t('Language'), value: tagOf(event, 'l')! }] : []),
      ],
      topics: topicsOf(event),
    });
  },
  [BOOK_REVIEW]: (event) => {
    const review = readReview(event);
    return card(t('Book review'), review ? `ISBN ${review.isbn}` : undefined, {
      status: review?.stars ? `${number(review.stars, 1)} / ${number(5)}` : undefined, summary: review?.warning ? undefined : review?.text, hint: review?.warning ? review.text : undefined,
      items: review ? [{ label: t('Open the book'), to: bookRoute(review.isbn) }] : [],
    });
  },
  [WEATHER_STATION]: (event) => card(t('Weather station'), tagOf(event, 'name'), {
    summary: tagOf(event, 'description'), place: placeOf(event),
    facts: [{ label: t('Sensors'), value: [...new Set(tagsOf(event, 'sensor').map(sensorLabel))].join(', ') }].filter((fact) => fact.value),
  }),
  [THEME_DEFINITION]: (event) => card(t('Look'), readTheme(event.tags)?.title),
  [APP]: (event) => card(t('App'), tagOf(event, 'name') ?? tagOf(event, 'd'), {
    summary: tagOf(event, 'summary') ?? event.content.slice(0, 220),
    image: sanitizeUrl(tagOf(event, 'icon')),
    body: event.content,
    facts: [
      { label: t('Platforms'), value: [...new Set(tagsOf(event, 'f').map(platformName))].join(', ') },
      ...(tagOf(event, 'license') ? [{ label: t('License'), value: tagOf(event, 'license')! }] : []),
    ].filter((fact) => fact.value),
    links: [...linksOf([tagOf(event, 'url')], t('Website')), ...linksOf([tagOf(event, 'repository')], t('Source code'))],
    topics: topicsOf(event),
  }),
  [APP_RELEASE]: (event) => card(t('App version'), `${tagOf(event, 'i') ?? ''} ${tagOf(event, 'version') ?? ''}`, {
    body: event.content,
    summary: event.content.slice(0, 220),
    facts: [
      ...(tagOf(event, 'c') ? [{ label: t('Channel'), value: tagOf(event, 'c')! }] : []),
      ...(tagOf(event, 'i') ? [{ label: t('App'), value: tagOf(event, 'i')!, to: addressRoute({ kind: APP, pubkey: event.pubkey, identifier: tagOf(event, 'i')! }) }] : []),
    ],
  }),
  [APP_ASSET]: (event) => card(t('App file'), tagOf(event, 'filename') ?? `${tagOf(event, 'i') ?? ''} ${tagOf(event, 'version') ?? ''}`, {
    facts: [
      { label: t('Platforms'), value: [...new Set(tagsOf(event, 'f').map(platformName))].join(', ') },
      { label: t('Size'), value: Number(tagOf(event, 'size')) > 0 ? formatBytes(Number(tagOf(event, 'size'))) : '' },
      { label: 'SHA-256', value: tagOf(event, 'x') ?? '' },
    ].filter((fact) => fact.value),
    links: linksOf(tagsOf(event, 'url'), t('Download')),
  }),
  [APP_SET]: (event) => card(t('App collection'), tagOf(event, 'title') ?? tagOf(event, 'd'), { summary: tagOf(event, 'description'), image: sanitizeUrl(tagOf(event, 'image')), items: itemsOf(event, APP) }),
  [TORRENT]: (event) => {
    const magnet = magnetLink(event);
    const files = event.tags.filter(([name, value]) => name === 'file' && value).map(([, name, size]) => ({ name, size: Number(size) > 0 ? Number(size) : undefined }));
    const total = files.reduce((sum, file) => sum + (file.size ?? 0), 0);
    return card(t('Torrent'), tagOf(event, 'title'), {
      body: event.content,
      facts: total ? [{ label: t('Size'), value: formatBytes(total) }] : [],
      copies: magnet ? [{ label: t('Magnet link'), value: magnet }] : [],
      links: idLinks(event),
      files,
      topics: topicsOf(event),
    });
  },
  [ROOT_SITE]: parseSite,
  [NAMED_SITE]: parseSite,
  [SITE_SNAPSHOT]: parseSite,
  [WEB_BOOKMARK]: (event) => {
    const url = bookmarkUrl(event);
    return card(t('Web link'), tagOf(event, 'title') ?? tagOf(event, 'd'), { summary: event.content, image: sanitizeUrl(tagOf(event, 'image')), links: linksOf([url]), topics: topicsOf(event) });
  },
  [GEOCACHE]: (event) => card(t('Geocache'), tagOf(event, 'name'), {
    status: tagsOf(event, 't').includes('archived') ? t('Ended') : undefined,
    summary: event.content,
    image: sanitizeUrl(tagOf(event, 'image')),
    facts: [
      { label: t('Difficulty'), value: tagOf(event, 'D') ? `${number(Number(tagOf(event, 'D')) || 1)}/${number(5)}` : '' },
      { label: t('Terrain'), value: tagOf(event, 'T') ? `${number(Number(tagOf(event, 'T')) || 1)}/${number(5)}` : '' },
      { label: t('Size'), value: CACHE_SIZES[tagOf(event, 'S') ?? '']?.() ?? '' },
      { label: t('Task'), value: tagOf(event, 'mission') ?? '' },
      ...(tagsOf(event, 'n').includes('first-to-find') ? [{ label: t('Prize'), value: t('First to find') }] : []),
      ...(HEX64.test(tagOf(event, 'F') ?? '') ? [{ label: t('Winner'), value: `${nip19.npubEncode(tagOf(event, 'F')!).slice(0, 14)}…`, to: profilePath(tagOf(event, 'F')!) }] : []),
    ].filter((fact) => fact.value),
    hint: tagOf(event, 'hint'),
    place: placeOf(event),
    topics: topicsOf(event, ['archived']),
  }),
  [GEOCACHE_FOUND]: (event) => card(t('Found it'), parseAddress(tagOf(event, 'a'))?.identifier, {
    summary: event.content,
    image: sanitizeUrl(tagOf(event, 'image')),
    facts: parseAddress(tagOf(event, 'a')) ? [{ label: t('Geocache'), value: t('Open'), to: addressRoute(parseAddress(tagOf(event, 'a'))!) }] : [],
  }),
  [GEOCACHE_LIST]: (event) => card(t('Geocache trail'), tagOf(event, 'title'), { summary: tagOf(event, 'description') ?? event.content.slice(0, 220), image: sanitizeUrl(tagOf(event, 'image')), body: event.content, items: itemsOf(event, GEOCACHE), place: placeOf(event) }),
  [TRADE]: parseTrade,
  [CASHU_MINT]: parseMint,
  [FEDIMINT]: parseMint,
  [MINT_REVIEW]: (event) => card(t('Mint review'), sanitizeUrl(tagOf(event, 'u')) ? host(sanitizeUrl(tagOf(event, 'u'))!) : tagOf(event, 'd')?.slice(0, 16), {
    summary: event.content,
    facts: parseAddress(tagOf(event, 'a')) ? [{ label: t('Mint'), value: t('Open'), to: addressRoute(parseAddress(tagOf(event, 'a'))!) }] : [],
  }),
  [RELAY_CHECK]: (event) => {
    const relay = checkedRelay(event);
    const info = readJson(event.content);
    const needs = tagsOf(event, 'R').filter((value) => !value.startsWith('!'));
    return card(t('Relay'), textIn(info, 'name') ?? (relay ? new URL(relay).host : tagOf(event, 'd')), {
      summary: textIn(info, 'description'),
      image: sanitizeUrl(textIn(info, 'icon')),
      facts: [
        ...(Number(tagOf(event, 'rtt-open')) > 0 ? [{ label: t('Connects in'), value: tf('{n} ms', { n: number(Number(tagOf(event, 'rtt-open')), 0) }) }] : []),
        ...(needs.length ? [{ label: t('Needs'), value: needs.map((need) => ({ auth: t('sign in'), payment: t('payment'), pow: t('proof of work'), writes: t('permission to write') })[need] ?? need).join(', ') }] : []),
        ...(tagOf(event, 'N') ? [{ label: 'NIPs', value: tagsOf(event, 'N').join(', ') }] : []),
      ],
      copies: relay ? [{ label: t('Address'), value: relay }] : [],
      topics: topicsOf(event),
    });
  },
  [RELAY_MONITOR]: (event) => card(t('Relay monitor'), undefined, { facts: [{ label: t('Checks'), value: tagsOf(event, 'c').join(', ') }, { label: t('Every'), value: Number(tagOf(event, 'frequency')) > 0 ? tf('{n} min', { n: number(Number(tagOf(event, 'frequency')) / 60, 0) }) : '' }].filter((fact) => fact.value) }),
  [CHESS_GAME]: (event) => {
    const head = (name: string) => new RegExp(`\\[${name}\\s+"([^"]*)"\\]`).exec(event.content)?.[1];
    const players = [head('White'), head('Black')].filter((name) => name && name !== '?');
    return card(t('Chess game'), players.length === 2 ? players.join(' - ') : head('Event'), {
      pgn: event.content,
      facts: [
        { label: t('Result'), value: head('Result') ?? '' }, { label: t('Event'), value: players.length === 2 ? head('Event') ?? '' : '' }, { label: t('Date'), value: head('Date')?.replace(/\./g, '-') ?? '' },
      ].filter((fact) => fact.value && !/^[*?-]+$/.test(fact.value)),
      copies: [{ label: 'PGN', value: event.content }],
    });
  },
  [COMMAND]: (event) => card(t('Command'), `/${tagOf(event, 'command') ?? ''}`, {
    summary: [tagOf(event, 'title'), tagOf(event, 'description')].filter(Boolean).join('\n'),
    facts: [
      ...(commandUsage(event) ? [{ label: t('How to write it'), value: commandUsage(event) }] : []),
      ...event.tags.filter(([name, argument]) => name === 'arg' && argument).slice(0, 10).map(([, argument, , , label, ...choices]) => ({ label: argument, value: [label, choices.join(', ')].filter(Boolean).join(': ') })).filter(({ value }) => value),
    ],
  }),
  [STALL]: (event) => { const data = readJson(event.content); return card(t('Shop'), textIn(data, 'name'), { summary: textIn(data, 'description'), facts: textIn(data, 'currency') ? [{ label: t('Currency'), value: textIn(data, 'currency')! }] : [] }); },
  [STALL_PRODUCT]: parseProduct,
};

/** `/ban <target> [reason]` */
export function commandUsage(event: NostrEvent): string {
  const parts = event.tags.filter(([name, argument]) => name === 'arg' && argument).map(([, argument, , need]) => need === 'optional' ? `[${argument}]` : `<${argument}>`);
  return parts.length ? [`/${tagOf(event, 'command')}`, ...parts].join(' ') : '';
}

export const isCommand = (event: NostrEvent): boolean => event.kind === COMMAND && /^[^\s@/]{1,64}$/.test(tagOf(event, 'command') ?? '') && !!tagOf(event, 'title');

function platformName(id: string): string {
  const names: [string, string][] = [['android', 'Android'], ['darwin', 'macOS'], ['macos', 'macOS'], ['linux', 'Linux'], ['windows', 'Windows'], ['ios', 'iOS'], ['freebsd', 'FreeBSD'], ['web', 'Web']];
  return names.find(([prefix]) => id.startsWith(prefix))?.[1] ?? id;
}

function itemsOf(event: NostrEvent, kind: number) {
  return tagsOf(event, 'a').map(parseAddress).filter((address) => address?.kind === kind).slice(0, 50)
    .map((address) => ({ label: address!.identifier, to: addressRoute(address!) }));
}

/** A torrent's ids in film and series databases, as links. */
function idLinks(event: NostrEvent): CardLink[] {
  const links: CardLink[] = [];
  for (const id of tagsOf(event, 'i')) {
    const imdb = /^imdb:(tt\d{5,10})$/.exec(id);
    const tmdb = /^tmdb:(movie|tv):(\d{1,9})$/.exec(id);
    const mal = /^mal:(anime|manga):(\d{1,9})$/.exec(id);
    const anilist = /^anilist:(?:(anime|manga):)?(\d{1,9})$/.exec(id);
    if (imdb) links.push({ label: 'IMDb', href: `https://www.imdb.com/title/${imdb[1]}/` });
    if (tmdb) links.push({ label: 'TMDB', href: `https://www.themoviedb.org/${tmdb[1]}/${tmdb[2]}` });
    if (mal) links.push({ label: 'MyAnimeList', href: `https://myanimelist.net/${mal[1]}/${mal[2]}` });
    if (anilist) links.push({ label: 'AniList', href: `https://anilist.co/${anilist[1] ?? 'anime'}/${anilist[2]}` });
  }
  return links.slice(0, 4);
}

function parseSite(event: NostrEvent): LibraryCard {
  const paths = event.tags.filter(([name, path, hash]) => name === 'path' && path && HEX64.test(hash ?? ''));
  return card(t('Site'), tagOf(event, 'title') ?? tagOf(event, 'd') ?? t('Home page'), {
    summary: tagOf(event, 'description'),
    facts: [{ label: t('Files'), value: number(paths.length) }],
    links: [...linksOf([siteUrl(event)], t('Open site')), ...linksOf([tagOf(event, 'source')], t('Source code'))],
    files: paths.map(([, name]) => ({ name })),
  });
}

/** Whether the app draws this kind as a Library card. */
export const isLibraryKind = (kind: number): boolean => kind in PARSERS;

/** A mini app is a shared file (kind 1063) of its own type, so it isn't a kind of its own here. */
function parseWebxdc(event: NostrEvent): LibraryCard {
  const app = webxdcOf(event);
  return card(t('Mini app'), app?.name, { summary: event.content.slice(0, 280), image: app?.image, facts: app?.size ? [{ label: t('Size'), value: formatBytes(app.size) }] : [] });
}

const cards = new WeakMap<NostrEvent, LibraryCard>();
export function parseLibraryItem(event: NostrEvent): LibraryCard | undefined {
  const parse = PARSERS[event.kind] ?? (isWebxdc(event) ? parseWebxdc : undefined);
  if (!parse) return undefined;
  let known = cards.get(event);
  if (!known) cards.set(event, known = parse(event));
  return known;
}

export const mapLink = (place: LatLon): string => osmLink(place);

/** All Library sections, in the order of the page's tabs. */
export function librarySections(): LibrarySection[] {
  return [
    { id: 'wiki', label: t('Wiki'), kinds: [WIKI], relays: ['wss://relay.wikifreedia.xyz/'], keep: (event) => !!tagOf(event, 'd') && !!event.content.trim() },
    { id: 'music', label: t('Music'), kinds: [MUSIC_TRACK], relays: ['wss://relay.ditto.pub/'], keep: (event) => !!tagOf(event, 'title') && !!sanitizeUrl(tagOf(event, 'url')), key: (event) => sanitizeUrl(tagOf(event, 'url'))! },
    { id: 'playlists', label: t('Albums and playlists'), kinds: [PLAYLIST], relays: ['wss://relay.ditto.pub/'], keep: (event) => !!tagOf(event, 'title') && tagOf(event, 'private') !== 'true' && tagsOf(event, 'a').some((value) => value.startsWith(`${MUSIC_TRACK}:`)) },
    { id: 'books', label: t('Books'), kinds: [EBOOK, BOOK_REVIEW], relays: ['wss://relay.ditto.pub/'], keep: (event) => event.kind === EBOOK ? !!bookFile(event) && !!tagOf(event, 'title') : !!readReview(event)?.text },
    { id: 'quizzes', label: t('Quizzes'), kinds: [QUIZ], relays: ['wss://relay.ditto.pub/'], keep: (event) => !!readQuiz(event) },
    { id: 'miniapps', label: t('Mini apps'), kinds: [FILE_KIND], only: { '#m': [WEBXDC_MIME] }, relays: ['wss://relay.ditto.pub/'], keep: (event) => !!webxdcOf(event), key: (event) => webxdcOf(event)!.hash },
    { id: 'colors', label: t('Colors'), kinds: [COLOR_MOMENT], relays: ['wss://relay.ditto.pub/'], keep: (event) => !!readColorMoment(event) },
    { id: 'ocarina', label: t('Ocarina songs'), kinds: [OCARINA], relays: ['wss://relay.ditto.pub/', 'wss://relay.primal.net/'], keep: (event) => !!readSong(event) },
    { id: 'objects', label: t('3D objects'), kinds: [OBJECT_3D], limit: 500, relays: ['wss://relay.ditto.pub/', 'wss://nos.lol/', 'wss://relay.primal.net/'], keep: (event) => !!readObject(event) },
    { id: 'podcasts', label: t('Podcasts'), kinds: [EPISODE, PODCAST], relays: [], keep: (event) => event.kind === PODCAST ? !!tagOf(event, 'title') : !!sanitizeUrl(tagOf(event, 'audio')) },
    { id: 'apps', label: t('Apps'), kinds: [APP], relays: ['wss://relay.zapstore.dev/'], keep: (event) => !!tagOf(event, 'name') },
    { id: 'code', label: t('Code'), kinds: [REPO], relays: ['wss://relay.ngit.dev/', 'wss://gitnostr.com/'], keep: (event) => !tagsOf(event, 't').includes('personal-fork') },
    { id: 'snippets', label: t('Snippets'), kinds: [SNIPPET], relays: [], keep: (event) => !!event.content.trim() && ['name', 'l', 'extension'].some((name) => !!tagOf(event, name)) },
    { id: 'links', label: t('Links'), kinds: [WEB_BOOKMARK], relays: [], keep: (event) => !!bookmarkUrl(event), key: (event) => bookmarkUrl(event)! },
    { id: 'sites', label: t('Sites'), kinds: [ROOT_SITE, NAMED_SITE], relays: [], keep: (event) => event.tags.some(([name, path]) => name === 'path' && path === '/index.html') },
    { id: 'torrents', label: t('Torrents'), kinds: [TORRENT], relays: [], keep: (event) => !!magnetLink(event), key: (event) => tagOf(event, 'x')!.toLowerCase() },
    { id: 'geocaches', label: t('Geocaches'), kinds: [GEOCACHE, GEOCACHE_LIST], relays: [], keep: (event) => event.kind === GEOCACHE_LIST || (!!placeOf(event) && !tagsOf(event, 't').includes('archived')) },
    { id: 'weather', label: t('Weather'), kinds: [WEATHER_STATION], relays: ['wss://relay.ditto.pub/', 'wss://relay.primal.net/'], keep: (event) => !!tagOf(event, 'name') && event.tags.some(([name]) => name === 'sensor') },
    { id: 'trades', label: t('Trades'), kinds: [TRADE], relays: ['wss://relay.mostro.network/'], keep: (event) => tagOf(event, 's') === 'pending' && !expired(event) },
    { id: 'mints', label: t('Mints'), kinds: [CASHU_MINT, FEDIMINT], relays: [], keep: (event) => (tagOf(event, 'n') ?? 'mainnet') === 'mainnet' && !!tagOf(event, 'u') && (event.kind === FEDIMINT || onInternet(tagOf(event, 'u'))), key: (event) => tagOf(event, 'u')! },
    { id: 'relays', label: t('Relays'), kinds: [RELAY_CHECK], relays: ['wss://relay.nostr.watch/', 'wss://relaypag.es/'], keep: (event) => onInternet(checkedRelay(event)), key: (event) => checkedRelay(event)! },
    { id: 'commands', label: t('Commands'), kinds: [COMMAND], relays: [], keep: isCommand },
    { id: 'chess', label: t('Chess'), kinds: [CHESS_GAME], relays: [], keep: (event) => /\d\./.test(event.content) },
    { id: 'shops', label: t('Shops'), kinds: [STALL_PRODUCT], relays: [], keep: (event) => !!textIn(readJson(event.content), 'name') },
  ];
}
