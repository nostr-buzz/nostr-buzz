import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { type Article, articleCoordinate } from '@/lib/social/articles';
import { HIGHLIGHT, type Highlight, highlightTags, parseHighlight } from '@/lib/social/highlights';
import { rememberDeleted } from '@/lib/social/localDeletions';
import { queryRelays } from '@/lib/social/queryRelays';

const NO_RELAYS: string[] = [];

function highlightsKey(coordinate: string) {
  return ['highlights', coordinate];
}

/** Everyone's highlights in one article, without those of people blocked or muted, or taken back. */
export function useArticleHighlights(article: Article, hints: string[] = NO_RELAYS) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const relays = useMemo(() => uniqueRelays([...hints, ...social]), [hints, social]);
  const coordinate = articleCoordinate(article);
  const query = useQuery({
    queryKey: highlightsKey(coordinate),
    queryFn: async ({ signal }) => {
      const events = await queryRelays(nostr, relays, [{ kinds: [HIGHLIGHT], '#a': [coordinate], limit: 300 }], signal, { grace: 1200, max: 8000 });
      return events.filter((event) => event.kind === HIGHLIGHT && verifyEvent(event));
    },
    staleTime: 60_000,
  });
  const visible = useVisible(query.data);
  const kept = useUndeleted(visible, relays);
  const highlights = useMemo(() => kept.flatMap((event) => parseHighlight(event, coordinate) ?? []), [kept, coordinate]);
  return { ...query, highlights };
}

/** Highlight words in an article, with a note when there is one. */
export function useAddHighlight() {
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ article, text, context, comment, relay }: { article: Article; text: string; context?: string; comment?: string; relay?: string }) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      const signed = await publish({ kind: HIGHLIGHT, content: text.trim(), tags: highlightTags(article, text, { context, comment, relay }) });
      client.setQueryData<NostrEvent[]>(highlightsKey(articleCoordinate(article)), (old) => old ? [...old, signed] : [signed]);
      return signed;
    },
  });
}

/** Take back one of this account's highlights (NIP-09). */
export function useRemoveHighlight() {
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ article, highlight }: { article: Article; highlight: Highlight }) => {
      if (!user || highlight.author !== user.pubkey) throw new Error(t('You can only remove your own.'));
      await publish({ kind: 5, content: '', tags: [['e', highlight.event.id], ['k', String(HIGHLIGHT)]] });
      rememberDeleted([highlight.event]);
      client.setQueryData<NostrEvent[]>(highlightsKey(articleCoordinate(article)), (old) => old?.filter((event) => event.id !== highlight.event.id));
    },
  });
}
