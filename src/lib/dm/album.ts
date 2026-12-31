import { DM_KIND, type ChatMessage } from '@/lib/dm/types';
import { isViewOnce } from '@/lib/dm/viewOnce';

/** Most photos in one album; more go out as the next album. */
export const ALBUM_MAX = 10;

/** A new album id: random hex, so albums from the same person never meet. */
export function newAlbumId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The album a photo belongs to, from its `album` tag. Others' values are checked before use. */
export function albumOf(message: ChatMessage): string | undefined {
  if (message.kind !== DM_KIND.file || isViewOnce(message)) return undefined;
  const type = message.tags.find(([name]) => name === 'file-type')?.[1] ?? '';
  if (!type.startsWith('image/')) return undefined;
  const id = message.tags.find(([name]) => name === 'album')?.[1];
  return id && /^[0-9a-f]{8,32}$/.test(id) ? id : undefined;
}
