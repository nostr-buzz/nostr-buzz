/** Videos and music from other sites that play inside a post. Nothing of theirs loads before a tap. */
export interface Embed {
  provider: 'YouTube' | 'Vimeo' | 'Spotify' | 'SoundCloud' | 'Apple Music' | 'Apple Podcasts';
  /** The link as written. */
  url: string;
  /** The site's own player. Always one of the hosts below, built from checked parts. */
  player: string;
  /** Width over height of a video, or the pixel height of a music player. */
  ratio?: number;
  height?: number;
  /** The site's cover, when its address is known without asking. */
  cover?: string;
}

const VIDEO_ID = /^[\w-]{11}$/;

/** "90", "90s", "1m30s" or "1h2m3s" in seconds. */
function seconds(value: string | null): number {
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(value ?? '');
  if (!match) return 0;
  return Math.min(86_400, Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0));
}

function youtube(url: URL): Embed | undefined {
  const path = url.pathname.split('/').filter(Boolean);
  const short = url.hostname === 'youtu.be';
  const id = short ? path[0] : url.pathname === '/watch' ? url.searchParams.get('v') : /^(?:shorts|live|embed|v)$/.test(path[0] ?? '') ? path[1] : undefined;
  if (!id || !VIDEO_ID.test(id)) return undefined;
  const start = seconds(url.searchParams.get('t') ?? url.searchParams.get('start'));
  return {
    provider: 'YouTube', url: url.href,
    player: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0&enablejsapi=1${start ? `&start=${start}` : ''}`,
    ratio: path[0] === 'shorts' && !short ? 9 / 16 : 16 / 9,
    cover: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  };
}

/** What plays in place of a link's card, or undefined for any other link. */
export function parseEmbed(link: string): Embed | undefined {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined;
  const host = url.hostname.replace(/^(?:www|m|music)\.(?=youtube\.com$)/, '').replace(/^www\./, '');
  const path = url.pathname.split('/').filter(Boolean);
  switch (host) {
    case 'youtube.com':
    case 'youtube-nocookie.com':
    case 'youtu.be':
      return youtube(url);
    case 'vimeo.com':
      return path.length === 1 && /^\d{5,12}$/.test(path[0])
        ? { provider: 'Vimeo', url: url.href, player: `https://player.vimeo.com/video/${path[0]}?autoplay=1&dnt=1`, ratio: 16 / 9 } : undefined;
    case 'open.spotify.com': {
      // Shared links may name a language first: /intl-de/track/…
      const [kind, id] = path[0]?.startsWith('intl-') ? path.slice(1) : path;
      if (!/^(?:track|album|playlist|artist|episode|show)$/.test(kind ?? '') || !/^[A-Za-z0-9]{22}$/.test(id ?? '')) return undefined;
      return { provider: 'Spotify', url: url.href, player: `https://open.spotify.com/embed/${kind}/${id}`, height: kind === 'track' || kind === 'episode' || kind === 'show' ? 152 : 352 };
    }
    case 'soundcloud.com':
      if (path.length < 2 || path.length > 3 || !path.every(part => /^[\w-]+$/.test(part))) return undefined;
      return {
        provider: 'SoundCloud', url: url.href, height: path[1] === 'sets' ? 352 : 166,
        player: `https://w.soundcloud.com/player/?url=${encodeURIComponent(`https://soundcloud.com/${path.join('/')}`)}&auto_play=true&show_teaser=false`,
      };
    case 'music.apple.com':
    case 'podcasts.apple.com': {
      const kind = path[1] ?? '';
      const id = path.at(-1) ?? '';
      if (!/^[a-z]{2}$/.test(path[0] ?? '') || !/^(?:album|playlist|song|podcast)$/.test(kind) || !/^(?:id)?\d+$|^pl\.[\w-]+$/.test(id)) return undefined;
      const track = url.searchParams.get('i');
      const one = track && /^\d+$/.test(track) ? track : undefined;
      return {
        provider: host === 'music.apple.com' ? 'Apple Music' : 'Apple Podcasts', url: url.href,
        player: `https://embed.${host}/${path[0]}/${kind}/${id}${one ? `?i=${one}` : ''}`,
        height: one || kind === 'song' ? 175 : 450,
      };
    }
    default:
      return undefined;
  }
}
