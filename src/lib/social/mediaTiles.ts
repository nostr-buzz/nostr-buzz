import type { NostrEvent } from '@nostrify/nostrify';

import { tokenize } from '@/lib/messageParts';
import { imetaMedia, mediaPostText } from '@/lib/social/media';
import { isPostKind } from '@/lib/social/notes';

export interface MediaTile {
  event: NostrEvent;
  url: string;
  video: boolean;
  poster?: string;
  /** Width over height, when the post says it. */
  ratio?: number;
}

/** The photos and videos in someone's posts, newest first, each leading back to its post. */
export function mediaTiles(events: readonly NostrEvent[]): MediaTile[] {
  return events.flatMap((event) => {
    if (!isPostKind(event.kind)) return [];
    const media = imetaMedia(event);
    return tokenize(mediaPostText(event)?.text ?? event.content, media.images, media.videos).flatMap((part): MediaTile[] => {
      if (part.type !== 'url' || !part.safe || (part.media !== 'image' && part.media !== 'video')) return [];
      const size = media.sizes.get(part.value);
      return [{ event, url: part.safe, video: part.media === 'video', poster: media.posters.get(part.value), ratio: size && size.width / size.height }];
    });
  });
}
