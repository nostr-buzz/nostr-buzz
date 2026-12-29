import { PUSH_SERVER } from '@/lib/push/client';

/**
 * Smaller pictures from our own server (deploy/server/README.md, "Pictures"): it fetches the
 * original, resizes it and sends WebP (animations stay animated), so a feed downloads tens of
 * kilobytes instead of whole camera photos. 'tiny' is a still of a few hundred bytes, shown
 * blurred meanwhile. When it can't, the app loads the original (lib/media/blobs.ts).
 */
export type PictureSize = 'avatar' | 'photo' | 'tiny';

/** KLIPY's rules forbid copies of its GIFs, so they always load from KLIPY itself. */
const KLIPY = /^static\d*\.klipy\.com$/i;
/** Longer links are refused by servers on the way; those load as they are. */
const MAX_URL = 2000;

function base64url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The address of `url` at `size` on our server, or undefined when it must load as it is. */
export function resizedPictureUrl(url: string, size: PictureSize): string | undefined {
  if (!PUSH_SERVER || url.length > MAX_URL || url.startsWith(`${PUSH_SERVER}/`)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || KLIPY.test(parsed.hostname)) return undefined;
  return `${PUSH_SERVER}/img/unsafe/${size}/${base64url(parsed.href)}.${size === 'tiny' ? 'jpg' : 'webp'}`;
}
