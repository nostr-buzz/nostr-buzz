import type { NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLiveSocialEvents } from '@/hooks/useLiveSocialEvents';
import { useSocialRelays } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import {
  ARTICLE_KIND, type Article, articleCoordinate, articleRelayHints, latestArticles, validArticleAuthor, validArticleIdentifier,
} from '@/lib/social/articles';
import { queryRelays } from '@/lib/social/queryRelays';

const PAGE_SIZE = 24;

function useArticleRelays(social: string[], author?: string) {
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  // An author's published work may only exist on a relay configured for writing.
  return useMemo(() => author && author === user?.pubkey
    ? uniqueRelays([...social, ...config.relayMetadata.relays.filter(r => r.write).map(r => r.url)])
    : social, [author, user?.pubkey, social, config.relayMetadata.relays]);
}

export function useVisibleArticles(revisions: Article[], relays: string[]) {
  const blocked = useBlockedSet();
  const articles = useMemo(() => revisions.filter(({ event }) => !blocked.has(event.pubkey)), [revisions, blocked]);
  // A kind 5 can address one signed revision (e), or all revisions through its timestamp (a).
  const filters: NostrFilter[] = [];
  for (let i = 0; i < articles.length; i += 100) {
    const batch = articles.slice(i, i + 100);
    const authors = [...new Set(batch.map(({ event }) => event.pubkey))].sort();
    filters.push(
      { kinds: [5], authors, '#e': batch.map(({ event }) => event.id).sort(), limit: 100 },
      { kinds: [5], authors, '#a': batch.map(articleCoordinate).sort(), limit: 100 },
    );
  }
  const deletions = useLiveSocialEvents(relays, filters, Math.max(200, articles.length * 2));
  return useMemo(() => {
    if (!deletions.events.length) return articles;
    const removedIds = new Set<string>();
    const removedThrough = new Map<string, number>();
    for (const deletion of deletions.events) {
      for (const [name, value] of deletion.tags) {
        if (name === 'e') removedIds.add(`${deletion.pubkey}:${value}`);
        if (name === 'a' && value?.startsWith(`${ARTICLE_KIND}:${deletion.pubkey}:`)) {
          removedThrough.set(value, Math.max(removedThrough.get(value) ?? -1, deletion.created_at));
        }
      }
    }
    return articles.filter(article => !removedIds.has(`${article.event.pubkey}:${article.event.id}`)
      && article.event.created_at > (removedThrough.get(articleCoordinate(article)) ?? -1));
  }, [articles, deletions.events]);
}

export function useArticles(author?: string) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const relays = useArticleRelays(social, author);
  const enabled = author === undefined || validArticleAuthor(author);
  const [since] = useState(() => Math.floor(Date.now() / 1000) - 60);
  const filter: NostrFilter = { kinds: [ARTICLE_KIND], ...(author !== undefined && { authors: [author] }), limit: PAGE_SIZE };
  const query = useInfiniteQuery({
    queryKey: ['social', 'articles', author ?? null, relays],
    enabled,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam: until, signal }) => {
      const upperBound = until ?? Math.floor(Date.now() / 1000) + 60;
      const rows = await queryRelays(nostr, relays, [{ ...filter, until: upperBound }], signal);
      const events = rows.filter(event => event.kind === ARTICLE_KIND && event.created_at <= upperBound
        && (author === undefined || event.pubkey === author)).sort((a, b) => b.created_at - a.created_at);
      // Relays have different histories. Page from the shared window, keeping all ties at its boundary.
      const boundary = events[PAGE_SIZE - 1]?.created_at;
      return {
        events: boundary === undefined ? events : events.filter(event => event.created_at >= boundary),
        next: boundary !== undefined && boundary > 0 ? boundary - 1 : undefined,
      };
    },
    getNextPageParam: last => last.next,
    staleTime: 60_000,
  });
  const liveFilters = enabled ? [{ ...filter, since }] : [];
  const live = useLiveSocialEvents(social, liveFilters, PAGE_SIZE * 8);
  const extra = relays.filter(url => !social.includes(url));
  const written = useLiveSocialEvents(extra, extra.length ? liveFilters : [], PAGE_SIZE * 8);
  const revisions = useMemo(() => latestArticles([
    ...live.events, ...written.events, ...(query.data?.pages.flatMap(page => page.events) ?? []),
  ], author), [live.events, written.events, query.data, author]);
  const articles = useVisibleArticles(revisions, relays);
  return { ...query, articles, isLoading: !articles.length && query.isLoading };
}

export function useArticle(pubkey: string, identifier: string, hints: readonly string[] = []) {
  const social = useSocialRelays();
  const relays = useArticleRelays(social, pubkey);
  const extra = uniqueRelays([...relays, ...articleRelayHints(hints)]).filter(url => !social.includes(url));
  const valid = validArticleAuthor(pubkey) && validArticleIdentifier(identifier);
  const filter: NostrFilter = { kinds: [ARTICLE_KIND], authors: [pubkey], '#d': [identifier], limit: 1 };
  // The social layout holds this source during publishing. Reuse its acknowledged local event
  // even when navigating to an naddr that includes an additional write-only relay.
  const live = useLiveSocialEvents(social, valid ? [filter] : [], 32);
  const hinted = useLiveSocialEvents(extra, valid && extra.length ? [filter] : [], 32);
  const revisions = useMemo(() => latestArticles([...live.events, ...hinted.events], pubkey, identifier),
    [live.events, hinted.events, pubkey, identifier]);
  const [article] = useVisibleArticles(revisions, uniqueRelays([...social, ...extra]));
  return { article, isLoading: !article && (live.isLoading || hinted.isLoading) };
}
