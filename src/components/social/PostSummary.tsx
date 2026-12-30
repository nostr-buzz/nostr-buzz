import type { NostrEvent } from '@nostrify/nostrify';
import { useState } from 'react';

import { MessageText } from '@/components/chat/MessageText';
import { GoalView } from '@/components/social/Goal';
import { PostAttachment } from '@/components/social/PostAttachment';
import { useCoversMedia } from '@/hooks/useCovers';
import { t, tf } from '@/lib/i18n';
import { isDrawnKind } from '@/lib/social/drawnKinds';
import { ZAP_GOAL } from '@/lib/social/goals';
import { isLibraryKind } from '@/lib/social/library';
import { imetaMedia, mediaPostText } from '@/lib/social/media';
import { contentWarning, postText } from '@/lib/social/notes';
import { parseVoiceNote, threadTitle } from '@/lib/social/postKinds';

/** What a post says, kept small: its photos are thumbnails, opened full size on tap. */
export function PostSummary({ event }: { event: NostrEvent }) {
  const covers = useCoversMedia();
  const [uncovered, setUncovered] = useState(false);
  const media = imetaMedia(event);
  const thing = isLibraryKind(event.kind);
  const cover = covers(event.pubkey) && !uncovered ? { label: t("From someone you don't follow"), onShow: () => setUncovered(true) } : undefined;
  const title = thing ? undefined : threadTitle(event);
  const voice = parseVoiceNote(event);
  return (
    <>
      {title && <p dir="auto" className="mt-1 text-sm font-semibold break-words">{title}</p>}
      {voice || thing ? null : isDrawnKind(event.kind) ? <MessageText content={mediaPostText(event)?.text ?? postText(event)} emojiTags={event.tags} imageUrls={media.images} videoUrls={media.videos} posters={media.posters} mediaSizes={media.sizes} mediaAlts={media.alts} hashtags fullMedia={false} cover={cover} className="mt-1 text-sm [&>p]:line-clamp-6" />
        : <p dir="auto" className="mt-1 line-clamp-3 text-sm text-muted-foreground">{event.tags.find(([name]) => name === 'alt')?.[1] ?? tf('Nostr event, kind {kind}', { kind: event.kind })}</p>}
      {!contentWarning(event) && <PostAttachment event={event} />}
      {event.kind === ZAP_GOAL && !contentWarning(event) && <GoalView event={event} variant="quote" />}
    </>
  );
}
