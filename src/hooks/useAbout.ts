import { useMemo } from 'react';

import { useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import type { ExternalSubject } from '@/lib/social/about';
import { BOOK_REVIEW, readReview } from '@/lib/social/books';
import { COMMENT } from '@/lib/social/notes';

/** What people here say about something outside Nostr: comments right on it and reviews of a book. */
export function useAbout({ id, kind }: ExternalSubject) {
  const social = useSocialRelays(true);
  const relays = useMemo(() => uniqueRelays([...social, 'wss://relay.ditto.pub/']), [social]);
  const live = useLiveSocialEvents(relays, [{ kinds: [COMMENT], '#I': [id], limit: 100 }, ...(kind === 'isbn' ? [{ kinds: [BOOK_REVIEW], '#d': [id], limit: 100 }] : [])], 300);
  const found = useMemo(() => live.events.filter((event) => event.kind === BOOK_REVIEW ? `isbn:${readReview(event)?.isbn}` === id
    : event.kind === COMMENT && event.tags.some(([name, value]) => name === 'I' && value === id) && !event.tags.some(([name]) => name === 'e')), [live.events, id]);
  return { events: useVisible(useUndeleted(found, relays)), isLoading: live.isLoading };
}
