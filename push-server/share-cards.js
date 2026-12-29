import { decode, npubEncode } from 'nostr-tools/nip19';
import { verifyEvent } from 'nostr-tools/pure';

/**
 * The page a link shows in other apps: a post, an article or a profile of nostr.buzz pasted into
 * a chat gets its author, text and picture instead of the plain logo.
 *
 * Only apps that fetch previews are sent here (see the Caddyfile); people get the app. Everything
 * shown is public and signed, and a post marked sensitive shows neither its text nor its picture.
 */

const SITE = 'https://nostr.buzz';
const OWN_DOMAIN = 'nostr.buzz';
/** Pictures drawn here for links that have none of their own (card-image.js). */
const DRAWN = 'https://push.nostr.buzz/card';
const LOGO = `${SITE}/icons/icon-512.png`;
const ABOUT = 'Share posts and articles, chat privately, make voice or video calls, and send bitcoin with your built-in Nostr wallet.';
const FRESH_MS = 10 * 60_000;
const MISSING_MS = 60_000;
const MAX_CACHED = 2000;
const MAX_ASKING = 24;
const PATH = /^\/(?:npub|nprofile|note|nevent|naddr)1[02-9ac-hj-np-z]{20,1500}$/;
/** A person by their Nostr address (NIP-05): /name@site.com */
const ADDRESS = /^\/([a-z0-9._-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i;
/** One of our own names: /milad is milad@nostr.buzz */
const NAME = /^\/([a-z0-9][a-z0-9_-]{1,29})$/i;
const PICTURE = /https:\/\/[^\s"'<>]+\.(?:png|jpe?g|gif|webp|avif)(?=[\s?#]|$)[^\s"'<>]*/i;

const escape = (text) => String(text).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const tag = (event, name) => event.tags.find((item) => item[0] === name)?.[1];

/** One line, without control or direction marks that could rearrange the card. */
function line(text, max) {
  const clean = String(text ?? '').replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const chars = [...clean];
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : clean;
}

function picture(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 1000 ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** A post's words, without the addresses that are only its media or quotes. */
const words = (text) => text.replace(/https:\/\/\S+\.(?:png|jpe?g|gif|webp|avif|mp4|webm|mov|m4v)\S*/gi, ' ')
  .replace(/nostr:(?:npub|nprofile|note|nevent|naddr)1[02-9ac-hj-np-z]+/g, ' ');

/** What a link points at, as a filter, or undefined when it is not one we show. */
function targetOf(path) {
  if (!PATH.test(path)) return undefined;
  let found;
  try {
    found = decode(path.slice(1));
  } catch {
    return undefined;
  }
  const { type, data } = found;
  if (type === 'npub') return { pubkey: data };
  if (type === 'nprofile') return { pubkey: data.pubkey };
  if (type === 'note') return { filter: { ids: [data], limit: 1 } };
  if (type === 'nevent') return { filter: { ids: [data.id], limit: 1 } };
  if (type === 'naddr') return { filter: { kinds: [data.kind], authors: [data.pubkey], '#d': [data.identifier], limit: 1 } };
  return undefined;
}

function matches(event, filter) {
  return (!filter.ids || filter.ids.includes(event.id)) && (!filter.kinds || filter.kinds.includes(event.kind))
    && (!filter.authors || filter.authors.includes(event.pubkey)) && (!filter['#d'] || filter['#d'].includes(tag(event, 'd') ?? ''));
}

const drawn = (path) => `${DRAWN}${path}.png`;

function page(path, { title, text, image, large = false, type = 'website' }) {
  const url = SITE + path;
  const description = text || ABOUT;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${escape(url)}">
<meta name="generator" content="SBC">
<link rel="author" href="https://sbc.om">
<meta property="og:site_name" content="nostr.buzz"><meta property="og:type" content="${type}">
<meta property="og:url" content="${escape(url)}"><meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}"><meta property="og:image" content="${escape(image ?? LOGO)}">
<meta name="twitter:card" content="${large && image ? 'summary_large_image' : 'summary'}">
</head><body><h1>${escape(title)}</h1><p>${escape(description)}</p><a href="${escape(url)}">nostr.buzz</a></body></html>
`;
}

/**
 * `ask(filter)` resolves to events from public relays. They are checked here. `resolve(address)`
 * gives the public key of a Nostr address, or null.
 */
export function openShareCards(ask, { resolve = async () => null, now = Date.now } = {}) {
  /** path -> { until, html, art } */
  const cache = new Map();
  const asking = new Map();

  const newest = async (filter) => (await ask(filter).catch(() => []))
    .filter((event) => matches(event, filter) && verifyEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];

  async function profileOf(pubkey) {
    const event = await newest({ kinds: [0], authors: [pubkey], limit: 1 });
    let data;
    try { data = JSON.parse(event?.content ?? '{}'); } catch { data = {}; }
    if (!data || typeof data !== 'object') data = {};
    const npub = npubEncode(pubkey);
    const name = [data.display_name, data.name].find((item) => typeof item === 'string' && item.trim());
    return { known: !!event, name: line(name || `${npub.slice(0, 12)}…${npub.slice(-4)}`, 60), about: line(typeof data.about === 'string' ? data.about : '', 200), picture: picture(data.picture),
      address: line(typeof data.nip05 === 'string' ? data.nip05.replace(/^_@/, '') : '', 60) };
  }

  async function build(path, target) {
    if (target.pubkey) {
      const { known, name, about, picture: avatar, address } = await profileOf(target.pubkey);
      const own = `/${npubEncode(target.pubkey)}`;
      return known ? {
        html: page(path, { title: `${name} on nostr.buzz`, text: about, image: drawn(own), large: true, type: 'profile' }),
        art: { name, address, text: about, avatar },
      } : undefined;
    }
    const event = await newest(target.filter);
    if (!event) return undefined;
    const author = await profileOf(event.pubkey);
    const by = { name: author.name, address: author.address, avatar: author.picture };
    if (event.tags.some((item) => item[0] === 'content-warning')) {
      return {
        html: page(path, { title: `${author.name} on nostr.buzz`, text: 'Sensitive content', image: drawn(path), large: true, type: 'article' }),
        art: { ...by, text: 'Sensitive content' },
      };
    }
    if (event.kind === 1) {
      const image = picture(event.content.match(PICTURE)?.[0]);
      const text = line(words(event.content), 280) || 'A post';
      return {
        html: page(path, { title: `${author.name} on nostr.buzz`, text, image: image ?? drawn(path), large: true, type: 'article' }),
        art: { ...by, text },
      };
    }
    // Articles, streams, events and the like name themselves in tags.
    const title = line(tag(event, 'title') || tag(event, 'name'), 120);
    const image = picture(tag(event, 'image') || tag(event, 'thumb'));
    if (!title) return { html: page(path, { title: `${author.name} on nostr.buzz`, image: drawn(path), large: true }), art: by };
    const summary = line(tag(event, 'summary'), 280);
    return {
      html: page(path, { title, text: summary || `By ${author.name}`, image: image ?? drawn(path), large: true, type: 'article' }),
      art: { ...by, title, text: summary },
    };
  }

  async function look(path) {
    const name = NAME.exec(path)?.[1].toLowerCase();
    const address = ADDRESS.exec(path)?.[1].toLowerCase() ?? (name && `${name}@${OWN_DOMAIN}`);
    const target = address ? undefined : targetOf(path);
    // A word that is nobody's name is a page of the app, which has a card of its own.
    const plain = { html: name ? undefined : page(target ? path : '/', { title: 'nostr.buzz' }) };
    if (!target && !address) return plain;
    const kept = cache.get(path);
    if (kept && kept.until > now()) return kept;
    let work = asking.get(path);
    if (!work) {
      if (asking.size >= MAX_ASKING) return plain;
      work = (async () => {
        if (!address) return build(path, target);
        const pubkey = await resolve(address);
        return pubkey ? build(path, { pubkey }) : undefined;
      })().catch(() => undefined).then((made) => {
        const entry = { until: now() + (made ? FRESH_MS : MISSING_MS), ...(made ?? plain) };
        cache.delete(path);
        cache.set(path, entry);
        if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
        return entry;
      }).finally(() => asking.delete(path));
      asking.set(path, work);
    }
    return work;
  }

  return {
    /** The page for a path. A link that can't be found gets the app's own card; undefined for a word that is no one's name. */
    page: async (path) => (await look(path)).html,
    /** What to draw for a path (card-image.js), or undefined when there is nothing to say. */
    art: async (path) => (await look(path)).art,
  };
}
