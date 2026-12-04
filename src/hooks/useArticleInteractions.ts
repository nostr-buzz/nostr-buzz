import { t } from '@/lib/i18n';
import { useNostr } from '@nostrify/react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef } from 'react';

import { useAuthor } from '@/hooks/useAuthor';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { acceptSocialEvent, useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useZapRelays } from '@/hooks/useSocial';
import { signedProfileUrl, useZapIssuers } from '@/hooks/useZapIssuers';
import { uniqueRelays } from '@/lib/dm/relays';
import { articleActivityFilters, articleCommentTags, articleReceiptVerifier, articleStats, articleTargetTags } from '@/lib/social/articleInteractions';
import { ARTICLE_KIND, type Article, articleCoordinate, articleRelayHints, articleRoute } from '@/lib/social/articles';
import { contentTags } from '@/lib/social/notes';
import { signInteraction } from '@/lib/social/signInteraction';
import { fetchLnurlPay } from '@/lib/zap';

export function useArticleInteractions(article: Article, hints: readonly string[], visible: boolean) {
  const { user } = useCurrentUser();
  const { nostr } = useNostr();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const client = useQueryClient();
  const blocked = useBlockedSet();
  const publicRelays = useZapRelays();
  const relays = uniqueRelays([...articleRelayHints(hints), ...publicRelays]);
  const hint = relays[0] ?? '';
  const activity = useLiveSocialEvents(relays, visible ? articleActivityFilters(article) : [], 2500);
  const revisions = useMemo(() => new Set([article.event.id, ...activity.events
    .filter(e => e.kind === ARTICLE_KIND && e.pubkey === article.event.pubkey && e.tags.find(([key]) => key === 'd')?.[1] === article.identifier)
    .map(e => e.id)]), [activity.events, article.event.id, article.event.pubkey, article.identifier]);
  const olderIds = [...revisions].filter(id => id !== article.event.id).sort();
  const older = useLiveSocialEvents(relays, visible && olderIds.length
    ? [{ kinds: [7, 16, 9735], '#e': olderIds, limit: 500 }] : [], 1500);
  const merged = useMemo(() => {
    const unique = new Map([...activity.events, ...older.events].filter(e => e.kind !== ARTICLE_KIND).map(e => [e.id, e]));
    return [...unique.values()].sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
  }, [activity.events, older.events]);
  const events = useUndeleted(merged, relays, visible);
  const { data: author } = useAuthor(article.event.pubkey);
  const { data: ownIssuers } = useZapIssuers();
  const profileUrl = useMemo(() => signedProfileUrl(author?.event, article.event.pubkey), [author?.event, article.event.pubkey]);
  const needsIssuer = visible && user?.pubkey !== article.event.pubkey && events.some(event => event.kind === 9735);
  const descriptor = useQuery({
    queryKey: ['lnurl-pay', profileUrl],
    queryFn: profileUrl ? ({ signal }) => fetchLnurlPay(profileUrl, AbortSignal.any([signal, AbortSignal.timeout(6000)])) : skipToken,
    enabled: needsIssuer && !!profileUrl,
    staleTime: 60_000, refetchInterval: needsIssuer ? 5 * 60_000 : false, retry: 1,
  });
  const issuer = descriptor.data?.allowsNostr ? descriptor.data.nostrPubkey : undefined;
  const me = user?.pubkey;
  const owner = article.event.pubkey;
  const readZap = useMemo(() => articleReceiptVerifier(owner, me === owner ? ownIssuers ?? [] : issuer ? [issuer] : [], blocked),
    [owner, me, ownIssuers, issuer, blocked]);
  const stats = useMemo(() => articleStats(article, revisions, events, me, blocked, readZap), [article, revisions, events, me, blocked, readZap]);

  async function publish(kind: number, content: string, tags: string[][], created_at = Math.floor(Date.now() / 1000)) {
    if (!user) throw new Error(t('Sign in to interact with this article.'));
    const signed = await signInteraction(user, { kind, content, tags, created_at });
    if (!mounted.current) throw new Error(t('The article or signing account changed.'));
    await nostr.event(signed, { signal: AbortSignal.timeout(5000) });
    acceptSocialEvent(nostr, signed);
    if (kind === 16 || kind === 1) {
      void client.invalidateQueries({ queryKey: ['social', 'feed'] });
      void client.invalidateQueries({ queryKey: ['social', 'profile-feed'] });
    }
  }

  return {
    user, stats, profileUrl, loading: activity.isLoading || older.isLoading, url: articleRoute(article, relays),
    async toggleLike() {
      if (stats.myLikes.length) return publish(5, '', [...stats.myLikes.map(e => ['e', e.id]), ['k', '7']]);
      // Liking again in the same second must produce an ID distinct from a deleted reaction.
      const now = Math.floor(Date.now() / 1000);
      const latest = activity.events.find(e => e.kind === 7 && e.pubkey === me);
      await publish(7, '+', articleTargetTags(article, hint), Math.max(now, (latest?.created_at ?? 0) + 1));
    },
    async react(token: string, tags: string[][]) {
      const last = merged.find(e => e.kind === 7 && e.pubkey === me && e.content === token);
      await publish(7, token, [...articleTargetTags(article, hint), ...tags], Math.max(Math.floor(Date.now() / 1000), (last?.created_at ?? 0) + 1));
    },
    async removeReactions(events: typeof stats.reactions) {
      const ids = events.filter(e => e.pubkey === me && e.kind === 7).map(e => ['e', e.id]);
      if (ids.length) await publish(5, '', [...ids, ['k', '7']]);
    },
    async repost() {
      if (stats.reposted) return;
      const protectedEvent = article.event.tags.some(([name]) => name === '-');
      const last = merged.find(e => e.kind === 16 && e.pubkey === me);
      await publish(16, protectedEvent ? '' : JSON.stringify(article.event), articleTargetTags(article, hint),
        Math.max(Math.floor(Date.now() / 1000), (last?.created_at ?? 0) + 1));
    },
    async comment(text: string, emojiTags: string[][]) {
      if (text.trim()) await publish(1111, text.trim(), [...articleCommentTags(article, hint), ...emojiTags]);
    },
    async quote(text: string, emojiTags: string[][]) {
      const reference = articleRoute(article, relays).slice(1);
      const content = [text.trim(), 'nostr:' + reference].filter(Boolean).join('\n\n');
      const tags = contentTags(content).filter(([name, value]) => !(name === 'p' && value === article.event.pubkey));
      await publish(1, content, [...tags, ...emojiTags, ['q', articleCoordinate(article), hint], ['p', article.event.pubkey]]);
    },
  };
}
