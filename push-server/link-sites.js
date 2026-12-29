/**
 * What sites say about their links besides their pages: oEmbed answers and icons.
 * Everything here only reads and builds addresses; server.js fetches them (public addresses only).
 */

const YOUTUBE_ID = /^[\w-]{11}$/;

/** The id of a YouTube video, whichever way its link is written. */
function youtubeId(url) {
  const host = url.hostname.replace(/^(?:www|m|music)\./, '');
  const [first, second] = url.pathname.split('/').filter(Boolean);
  const id = host === 'youtu.be' ? first
    : host !== 'youtube.com' ? undefined
    : url.pathname === '/watch' ? url.searchParams.get('v')
    : /^(?:shorts|live|embed)$/.test(first ?? '') ? second : undefined;
  return id && YOUTUBE_ID.test(id) ? id : undefined;
}

/** Sites whose pages tell a server little or nothing, but that answer oEmbed. */
const PROVIDERS = [
  { hosts: /^(?:www\.|mobile\.)?(?:twitter|x)\.com$/, path: /^\/\w+\/status\/\d+/, ask: 'https://publish.twitter.com/oembed?omit_script=1&dnt=1', site: 'X' },
  { hosts: /^(?:www\.|old\.|new\.)?reddit\.com$/, path: /^\/r\/[^/]+\/comments\//, ask: 'https://www.reddit.com/oembed?', site: 'Reddit' },
  { hosts: /^(?:www\.)?tiktok\.com$/, path: /^\/@[^/]+\/video\/\d+/, ask: 'https://www.tiktok.com/oembed?', site: 'TikTok' },
  { hosts: /^(?:www\.|m\.)?soundcloud\.com$/, path: /^\/[^/]+\/[^/]+/, ask: 'https://soundcloud.com/oembed?format=json', site: 'SoundCloud' },
];

/** Where to ask about a link instead of reading its page, or undefined for most sites. */
export function oembedOf(link) {
  const url = new URL(link);
  const id = youtubeId(url);
  if (id) {
    return {
      ask: `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`,
      site: 'YouTube', image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    };
  }
  const provider = PROVIDERS.find(({ hosts, path }) => hosts.test(url.hostname) && path.test(url.pathname));
  return provider && { ask: `${provider.ask}${/[?&]$/.test(provider.ask) ? '' : '&'}url=${encodeURIComponent(link)}`, site: provider.site };
}

const string = (value) => (typeof value === 'string' && value.trim() ? value : undefined);

/** The words of the first paragraph of an embed (a post on X), without its tags. */
const quoted = (html) => string(/<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(string(html) ?? '')?.[1]?.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ''));

/** Title, author and picture from an oEmbed answer; still to be clipped and checked by the caller. */
export function readOembed(text, { site, image } = {}) {
  let answer;
  try {
    answer = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!answer || typeof answer !== 'object') return undefined;
  const author = string(answer.author_name);
  const title = string(answer.title) ?? author;
  if (!title) return undefined;
  return {
    title,
    description: string(answer.title) ? author : quoted(answer.html),
    site: site ?? string(answer.provider_name),
    image: image ?? string(answer.thumbnail_url),
  };
}

function attribute(tag, name) {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return match ? match[1] ?? match[2] ?? match[3] : undefined;
}

const linksOf = (html) => html.match(/<link\b[^>]*>/gi) ?? [];

/** The oEmbed address a page names for itself. */
export function oembedLink(html) {
  const tag = linksOf(html).find((link) => /application\/json\+oembed/i.test(attribute(link, 'type') ?? ''));
  return tag && attribute(tag, 'href')?.replace(/&amp;/g, '&');
}

/** A page's icons, the best for a small square first, then the usual place. */
export function iconLinks(html, base) {
  const found = [];
  for (const tag of linksOf(html)) {
    const rel = (attribute(tag, 'rel') ?? '').toLowerCase().split(/\s+/);
    const touch = rel.some((item) => item.startsWith('apple-touch-icon'));
    if (!touch && !rel.includes('icon')) continue;
    const href = attribute(tag, 'href')?.replace(/&amp;/g, '&');
    if (!href || href.startsWith('data:')) continue;
    const size = Number(/(\d+)x\d+/i.exec(attribute(tag, 'sizes') ?? '')?.[1]) || (touch ? 180 : 16);
    // Large enough to be sharp at 32 px, and no larger than needed.
    found.push({ href, rank: size >= 48 ? size : 10_000 - size });
  }
  const urls = [];
  for (const { href } of [...found.sort((a, b) => a.rank - b.rank).slice(0, 3), { href: '/favicon.ico' }]) {
    try {
      const url = new URL(href, base).href;
      if (url.startsWith('https:') && !urls.includes(url)) urls.push(url);
    } catch { /* Not an address. */ }
  }
  return urls;
}
