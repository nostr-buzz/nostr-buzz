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

/**
 * Posts on other networks, drawn in the app as posts. Each network answers this for anyone who
 * asks: X and Reddit with oEmbed (no pictures or counts), Bluesky and Mastodon with the post.
 */
const POSTS = [
  {
    network: 'X', hosts: /^(?:www\.|mobile\.)?(?:twitter|x)\.com$/, path: /^\/\w{1,20}\/status\/\d{1,25}(?:\/|$)/,
    ask: (url) => `https://publish.twitter.com/oembed?omit_script=1&dnt=1&url=${encodeURIComponent(`https://x.com${url.pathname}`)}`,
    read: (answer) => {
      const written = string(answer.html) ?? '';
      return {
        name: answer.author_name, handle: `@${/^https:\/\/(?:twitter|x)\.com\/(\w{1,20})$/.exec(answer.author_url)?.[1] ?? ''}`,
        text: plain(/<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(written)?.[1]),
        at: Date.parse(`${/<a\b[^>]*>([A-Z][a-z]+ \d{1,2}, \d{4})<\/a>\s*<\/blockquote>/.exec(written)?.[1]} UTC`),
      };
    },
  },
  {
    network: 'Bluesky', hosts: /^bsky\.app$/, path: /^\/profile\/[\w.:-]{3,253}\/post\/\w{5,30}\/?$/,
    ask: (url) => {
      const [, who, , id] = url.pathname.split('/').filter(Boolean);
      return `https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?depth=0&parentHeight=0&uri=${encodeURIComponent(`at://${who}/app.bsky.feed.post/${id}`)}`;
    },
    read: (answer) => {
      const post = answer.thread?.post;
      if (!post?.author || !post.record) return undefined;
      // Its author asked that only signed-in people see it.
      if (post.author.labels?.some((label) => label?.val === '!no-unauthenticated')) return undefined;
      const media = post.embed?.media ?? post.embed;
      const covered = [...(post.labels ?? []), ...(post.author.labels ?? [])].some((label) => /^(?:porn|sexual|nudity|graphic-media|!hide|!warn)$/.test(label?.val));
      return {
        name: post.author.displayName || post.author.handle, handle: `@${post.author.handle}`, avatar: post.author.avatar, text: post.record.text,
        images: covered ? [] : media?.images?.map?.((image) => image?.thumb) ?? [media?.thumbnail ?? media?.external?.thumb],
        video: !!media?.playlist, at: Date.parse(post.record.createdAt), replies: post.replyCount, reposts: post.repostCount, likes: post.likeCount,
      };
    },
  },
  {
    network: 'Reddit', hosts: /^(?:www\.|old\.|new\.)?reddit\.com$/, path: /^\/r\/\w{2,30}\/comments\/\w+/,
    ask: (url) => `https://www.reddit.com/oembed?url=${encodeURIComponent(`https://www.reddit.com${url.pathname}`)}`,
    read: (answer, url) => ({ name: `r/${url.pathname.split('/')[2]}`, handle: string(answer.author_name) && `u/${answer.author_name}`, text: answer.title }),
  },
  {
    // Any server that speaks Mastodon's language: the address says so, and its answer has to agree.
    network: 'Mastodon', hosts: /./, path: /^\/@[\w.-]{1,60}(?:@[\w.-]{3,100})?\/\d{8,25}\/?$/,
    ask: (url) => `${url.origin}/api/v1/statuses/${url.pathname.split('/').filter(Boolean)[1]}`,
    read: (answer, url) => {
      const { account } = answer;
      if (!account?.acct || !/^(?:public|unlisted)$/.test(answer.visibility)) return undefined;
      const media = Array.isArray(answer.media_attachments) ? answer.media_attachments : [];
      return {
        name: account.display_name || account.username, handle: `@${account.acct}${account.acct.includes('@') ? '' : `@${url.hostname}`}`, avatar: account.avatar_static,
        text: string(answer.spoiler_text) ?? plain(answer.content),
        images: answer.sensitive ? [] : media.map((item) => item?.preview_url), video: !answer.sensitive && media.some((item) => /^(?:video|gifv)$/.test(item?.type)),
        at: Date.parse(answer.created_at), replies: answer.replies_count, reposts: answer.reblogs_count, likes: answer.favourites_count,
      };
    },
  },
];

/** The words of a piece of HTML, a line for each paragraph. The app draws them as text only. */
function plain(html) {
  return string(html)?.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p\b[^>]*>/gi, '\n\n').replace(/<[^>]*>/g, '');
}

/** Where to ask for a post on another network, or undefined for any other link. */
export function postOf(link) {
  const url = new URL(link);
  const site = POSTS.find(({ hosts, path }) => hosts.test(url.hostname) && path.test(url.pathname));
  return site && { network: site.network, ask: site.ask(url) };
}

/** The post in a network's answer. `tidy` decodes and shortens text, `clean` checks an address. */
export function readPost(link, body, { tidy, clean }) {
  const url = new URL(link);
  const site = POSTS.find(({ hosts, path }) => hosts.test(url.hostname) && path.test(url.pathname));
  let found;
  try {
    found = site?.read(JSON.parse(body), url);
  } catch { /* Not the answer it should be. */ }
  const name = tidy(string(found?.name), 100);
  const text = tidy(string(found?.text), 1000);
  const images = (Array.isArray(found?.images) ? found.images : []).flatMap((image) => (string(image) && clean(image)) || []).slice(0, 4);
  if (!name || (!text && !images.length)) return undefined;
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : undefined);
  return {
    network: site.network, name, handle: found.handle?.length > 1 ? tidy(found.handle, 100) : undefined, avatar: string(found.avatar) && (clean(found.avatar) || undefined),
    text, images, video: found.video === true || undefined, at: Number.isFinite(found.at) && found.at > 0 ? Math.floor(found.at / 1000) : undefined,
    replies: count(found.replies), reposts: count(found.reposts), likes: count(found.likes),
  };
}
