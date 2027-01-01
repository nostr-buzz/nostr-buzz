import type { NostrEvent } from '@nostrify/nostrify';
import { useSeoMeta } from '@unhead/react';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { DiscoverySearch, ProfileSearchLink } from '@/components/social/Discovery';
import { FeedEmpty, FeedList, RetryButton } from '@/components/social/FeedList';
import { FollowButton } from '@/components/social/FollowButton';
import { PacksEntry } from '@/components/social/FollowPacks';
import { SocialHeader } from '@/components/social/SocialLayout';
import { TopicHeader, TrendingTopics } from '@/components/social/Topics';
import { TrustBadge } from '@/components/social/TrustBadge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { LoadingRows } from '@/components/loading/ContentSkeletons';
import { type ContactProfile, useContactProfiles } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type NetworkPerson, useExploreNetwork } from '@/hooks/useExploreNetwork';
import { useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { feedFilters, mergeFeedPages, useFeed, useRecentNotes, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { usePostSearch } from '@/hooks/usePostSearch';
import { useSortedFeed } from '@/hooks/useSortedFeed';
import { useProfileSearch } from '@/hooks/useProfileSearch';
import { displayName } from '@/lib/format';
import { tokenize } from '@/lib/messageParts';
import { genericRepost, contentWarning, feedPack, GENERIC_REPOST, isReply, NOTE, REPOST, repostedEvent, trendingTopics } from '@/lib/social/notes';
import { EMOJI_PACK_KIND } from '@/lib/social/notificationTarget';

import { t, tf } from '@/lib/i18n';
// Posts are listed newest first, so the tab is named as on X. Its address stays `posts`.
const views = { posts: t('Latest'), hot: t('Hot'), rising: t('Rising'), people: t('People'), media: t('Media'), topics: t('Topics') } as const;

function PeopleResults({ people }: { people: ContactProfile[] }) {
  return <ul className="divide-y">{people.map(person =>
    <li key={person.pubkey} className="flex items-center gap-3 px-4 py-3 sm:px-6">
      <ProfileSearchLink {...person} />
      <TrustBadge pubkey={person.pubkey} />
      <FollowButton pubkey={person.pubkey} icon={false} className="h-9" />
    </li>)}</ul>;
}

function SearchPeople({ query }: { query: string }) {
  const search = useProfileSearch(query, true, true);
  if (search.data?.length) return <PeopleResults people={search.data} />;
  if (search.isFetching) return <LoadingRows round label={t('Searching profiles')} />;
  if (search.isError) return <FeedEmpty><p>{t('Couldn’t reach the search relays.')}</p>
    <button type="button" onClick={() => void search.refetch()} className="mt-2 rounded-lg px-3 py-2 font-semibold text-foreground underline">{t('Try again')}</button>
  </FeedEmpty>;
  return <FeedEmpty>{t('No matching profiles found on the search relays.')}</FeedEmpty>;
}

/** Posts with these words from all of Nostr, not only the reader's network. */
function SearchPosts({ query }: { query: string }) {
  const search = usePostSearch(query);
  return <FeedList events={search.events} loading={search.isLoading} hasMore={!!search.hasNextPage} loadingMore={search.isFetchingNextPage}
    onMore={() => { if (search.hasNextPage && !search.isFetchingNextPage) void search.fetchNextPage(); }}
    onRefresh={() => search.refetch()} failed={search.isError}
    empty={<FeedEmpty>
      <p>{search.isError ? t('Couldn’t reach the search relays.') : t('No matching posts found.')}</p>
      {search.isError && <RetryButton onRetry={() => search.refetch()} />}
    </FeedEmpty>} />;
}

/** What everyone on Nostr is reacting to, not only the reader's network. */
function SortedPosts({ sort }: { sort: 'hot' | 'rising' }) {
  const feed = useSortedFeed(sort);
  return <FeedList events={feed.events} loading={feed.isLoading} hasMore={false} loadingMore={false} onMore={() => {}}
    onRefresh={() => feed.refetch()} failed={feed.isError}
    empty={<FeedEmpty><p>{t('No posts yet.')}</p><RetryButton onRetry={() => feed.refetch()} /></FeedEmpty>} />;
}

function NetworkPeople({ suggestions }: { suggestions: NetworkPerson[] }) {
  const keys = suggestions.flatMap(p => [p.pubkey, ...p.via.slice(0, 1)]);
  const profiles = useContactProfiles([...new Set(keys)]);
  const byPubkey = new Map(profiles.data?.map(p => [p.pubkey, p]));
  return <ul className="divide-y">{suggestions.map(p => {
    const reason = p.following ? (p.follower ? t('You follow each other') : t('You follow'))
      : p.follower ? t('Follows you') : p.via.length > 1 ? tf('{n} shared connections', { n: p.via.length })
      : tf('Connected through {name}', { name: displayName(p.via[0], byPubkey.get(p.via[0])?.metadata) });
    return <li key={p.pubkey} className="flex items-center gap-3 px-4 py-3 sm:px-6">
      <ProfileSearchLink {...byPubkey.get(p.pubkey)} pubkey={p.pubkey} reason={reason} reasonTags={byPubkey.get(p.via[0])?.emojiTags} />
      <FollowButton pubkey={p.pubkey} icon={false} className="h-9" />
    </li>;
  })}</ul>;
}

function useNetworkNotes(directAuthors: string[], widerAuthors: string[], tag?: string) {
  const relays = useSocialRelays();
  const filters = [];
  for (const group of [directAuthors, widerAuthors]) {
    for (let i = 0; i < group.length; i += 32) {
      filters.push(...feedFilters({ limit: 24, ...(tag && { '#t': [tag] }) }, group.slice(i, i + 32)));
    }
  }
  const live = useLiveSocialEvents(relays, filters, 320);
  const current = useMemo(() => mergeFeedPages([live.events]), [live.events]);
  const visible = useVisible(useUndeleted(current, relays));
  return { visible, isLoading: live.isLoading };
}

/** What a generic repost can be found by: a title, or the words of the post inside. */
function repostWords(event: NostrEvent): string | undefined {
  const original = genericRepost(event)?.embedded;
  return original && ('title' in original ? original.title : original.event.content);
}

function NetworkPosts({ directAuthors, widerAuthors, tag, needle, loading }: {
  directAuthors: string[]; widerAuthors: string[]; tag?: string; needle: string; loading: boolean;
}) {
  const { visible, isLoading } = useNetworkNotes(directAuthors, widerAuthors, tag);
  const posts = useMemo(() => {
    const direct = new Set(directAuthors);
    const wider = new Set(widerAuthors);
    const counts = new Map<string, number>();
    const close: NostrEvent[] = [];
    const extended: NostrEvent[] = [];
    for (const e of visible) {
      if ((!direct.has(e.pubkey) && !wider.has(e.pubkey)) || isReply(e)) continue;
      if (!tag && needle) {
        const content = e.kind === REPOST ? repostedEvent(e)?.content
          : e.kind === GENERIC_REPOST ? repostWords(e)
          : e.kind === EMOJI_PACK_KIND ? feedPack(e)?.title : e.content;
        if (!content?.toLowerCase().includes(needle)) continue;
      }
      const count = counts.get(e.pubkey) ?? 0;
      if (count >= 2) continue;
      counts.set(e.pubkey, count + 1);
      (direct.has(e.pubkey) ? close : extended).push(e);
    }
    // Both circles get room. Unused places go to the other circle.
    const fromClose = Math.max(12, 24 - extended.length);
    return [...close.slice(0, fromClose), ...extended.slice(0, 24 - Math.min(close.length, fromClose))]
      .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
  }, [directAuthors, widerAuthors, visible, tag, needle]);
  return <FeedList events={posts} loading={loading || isLoading} hasMore={false} loadingMore={false} onMore={() => {}} end={null}
    empty={<FeedEmpty>{needle ? t('No matching posts in your network.') : t('No posts from your network yet.')}</FeedEmpty>} />;
}

function PeopleOnTopic({ network, tag }: { network: ReturnType<typeof useExploreNetwork>; tag: string }) {
  const { visible, isLoading } = useNetworkNotes(network.directAuthors, network.widerAuthors, tag);
  const keys = [...new Set(visible.filter(e => !isReply(e)).map(e => e.pubkey))].slice(0, 24);
  const profiles = useContactProfiles(keys);
  if (keys.length) return <PeopleResults people={profiles.data ?? keys.map(pubkey => ({ pubkey }))} />;
  if (network.loading || isLoading) return <LoadingRows round label={t('Loading your network')} />;
  return <FeedEmpty>{t('No one in your network has posted about this topic yet.')}</FeedEmpty>;
}

function NetworkDiscovery({ owner, people, tag, needle }: { owner: string; people: boolean; tag?: string; needle: string }) {
  const network = useExploreNetwork(owner);
  if (!people) return <NetworkPosts {...network} tag={tag} needle={needle} />;
  if (tag) return <PeopleOnTopic network={network} tag={tag} />;
  return <>
    <PacksEntry />
    {network.suggestions.length ? <NetworkPeople suggestions={network.suggestions} />
      : network.loading ? <LoadingRows round label={t('Loading your network')} />
      : <FeedEmpty>{t('Follow people to discover more accounts through your network.')}</FeedEmpty>}
  </>;
}

function PublicDiscovery({ selected, tag, needle }: { selected: string; tag?: string; needle: string }) {
  const global = useFeed('global');
  const relays = useSocialRelays();
  const tagged = useLiveSocialEvents(relays, tag ? [{ kinds: [NOTE], '#t': [tag], limit: 80 }] : [], 160);
  const taggedPosts = useVisible(useUndeleted(tagged.events, relays));
  const source = tag ? taggedPosts : global.events;
  const loading = tag ? tagged.isLoading : global.isLoading;
  const notes = useMemo(() => source.filter(event => event.kind === NOTE), [source]);
  const posts = useMemo(() => notes.filter(event => {
    if (!tag && needle && !event.content.toLowerCase().includes(needle)) return false;
    return (!contentWarning(event) && (event.tags.some(t => t[0] === 'imeta' && t.some(v => /^m (image|video)\//.test(v))) ||
      tokenize(event.content).some(p => p.type === 'url' && (p.media === 'image' || p.media === 'video'))));
  }), [notes, tag, needle]);
  const recent = useRecentNotes(selected === 'topics');
  const topics = useMemo(() => {
    const sample = new Map([...notes, ...recent.events].map(event => [event.id, event]));
    return trendingTopics([...sample.values()].filter(e => !contentWarning(e)));
  }, [notes, recent.events]);
  const filter = needle.replace(/^#/, '');

  if (selected === 'topics') {
    if ((loading || recent.isLoading) && !topics.length) return <LoadingRows round label={t('Loading recent activity')} />;
    return topics.some(item => item.topic.includes(filter)) ? <TrendingTopics topics={topics} filter={filter} />
      : <FeedEmpty>{t('No matching topics in recent posts.')}</FeedEmpty>;
  }
  // Without a topic, photos and videos come from the Global timeline, so they can page with it.
  const more = !tag && !!global.hasNextPage;
  return <FeedList events={posts} loading={loading} hasMore={more} loadingMore={!tag && global.isFetchingNextPage}
    onMore={() => { if (more && !global.isFetchingNextPage) void global.fetchNextPage(); }} end={tag ? null : undefined}
    empty={<FeedEmpty>{t('No matching photos or videos in recent posts.')}</FeedEmpty>} />;
}

export function ExplorePage() {
  useSeoMeta({ title: t('Explore · nostr.buzz') });
  const [params] = useSearchParams();
  const view = params.get('view') ?? 'posts';
  const selected = Object.hasOwn(views, view) ? view : 'posts';
  const query = (params.get('q') ?? '').trim().slice(0, 160);
  const needle = query.toLowerCase();
  const tag = /^#[\p{L}\p{M}\p{N}_-]{1,64}$/u.test(query) ? needle.slice(1) : undefined;
  const { user } = useCurrentUser();
  // These two are lists made by a relay: they can't be searched. Words typed there look through the latest posts.
  const worldwide = !query && (selected === 'hot' || selected === 'rising') ? selected : undefined;

  return <>
    <SocialHeader>
      <div className="flex min-h-14 items-center px-4 sm:px-6"><h1 className="font-display text-xl font-bold">{t('Explore')}</h1></div>
      <div className="px-4 sm:px-6">
        <DiscoverySearch key={query + selected} initial={query} section={params.has('view') ? selected : undefined} />
      </div>
      <ScrollArea axis="x" className="mt-2">
      <nav aria-label={t('Explore categories')} className="page-tabs w-full min-w-max px-2 sm:px-4 [&>a]:px-2.5 [&>a]:whitespace-nowrap">
        {Object.entries(views).map(([key, label]) => {
          const next = new URLSearchParams(params);
          next.set('view', key);
          return <Link key={key} to={{ pathname: '/social/explore', search: next.toString() }} aria-current={key === selected ? 'page' : undefined}>{label}</Link>;
        })}
      </nav>
      </ScrollArea>
    </SocialHeader>
    <section key={selected} aria-label={views[selected as keyof typeof views]} className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
      {tag && !worldwide && selected !== 'topics' && <TopicHeader tag={tag} />}
      {worldwide ? <SortedPosts sort={worldwide} />
        : selected === 'media' || selected === 'topics' ? <PublicDiscovery selected={selected} tag={tag} needle={needle} />
        : selected === 'people' && query && !tag ? <SearchPeople query={query} />
        : selected !== 'people' && query && !tag ? <SearchPosts key={query} query={query} />
        : user ? <NetworkDiscovery key={user.pubkey} owner={user.pubkey} people={selected === 'people'} tag={tag} needle={needle} />
        : <FeedEmpty><p className="mb-3">{t('Sign in to discover posts and people from your network.')}</p><LoginArea /></FeedEmpty>}
    </section>
  </>;
}
