import type { NostrEvent } from '@nostrify/nostrify';
import { useSeoMeta } from '@unhead/react';
import { nip19 } from 'nostr-tools';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { ProfileAvatar } from '@/components/chat/UserAvatar';
import { DiscoverySearch, TopicLinks } from '@/components/social/Discovery';
import { FeedEmpty, FeedList } from '@/components/social/FeedList';
import { FollowButton } from '@/components/social/FollowButton';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Skeleton } from '@/components/ui/skeleton';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useFeed, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { displayName, shortNpub } from '@/lib/format';
import { tokenize } from '@/lib/messageParts';
import { contentWarning, NOTE, recentTopics } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

const views = { posts: 'Posts', people: 'People', media: 'Media', topics: 'Topics' } as const;

function ActivePeople({ events, query }: { events: NostrEvent[]; query: string }) {
  const keys = useMemo(() => [...new Set(events.map(event => event.pubkey))].slice(0, 60), [events]);
  const profiles = useContactProfiles(keys);
  const people = (profiles.data ?? keys.map(pubkey => ({ pubkey, metadata: undefined }))).filter(({ pubkey, metadata }) =>
    [displayName(pubkey, metadata), metadata?.name, metadata?.nip05, nip19.npubEncode(pubkey)].some(name => name?.toLowerCase().includes(query)));
  if (keys.length && profiles.isLoading && query && !people.length) return <Skeleton aria-label="Loading people" className="m-5 h-16" />;
  if (!people.length) return <FeedEmpty>No matching people in recent activity.</FeedEmpty>;
  return <ul className="divide-y">{people.map(({ pubkey, metadata }) =>
    <li key={pubkey} className="flex items-center gap-3 px-4 py-3 sm:px-6">
      <Link to={`/${nip19.npubEncode(pubkey)}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg hover:underline">
        <ProfileAvatar pubkey={pubkey} metadata={metadata} />
        <span className="min-w-0"><bdi className="block truncate font-semibold">{displayName(pubkey, metadata)}</bdi>
          <bdi className="block truncate text-sm text-muted-foreground">{metadata?.nip05 || shortNpub(pubkey)}</bdi></span>
      </Link>
      <FollowButton pubkey={pubkey} icon={false} className="h-9" />
    </li>)}</ul>;
}

export function ExplorePage() {
  useSeoMeta({ title: 'Explore · nostr.buzz' });
  const [params] = useSearchParams();
  const view = params.get('view') ?? 'posts';
  const selected = Object.hasOwn(views, view) ? view : 'posts';
  const query = (params.get('q') ?? '').trim().slice(0, 160);
  const needle = query.toLowerCase();
  const tag = /^#[\p{L}\p{M}\p{N}_-]{1,64}$/u.test(query) ? needle.slice(1) : undefined;
  const global = useFeed('global');
  const relays = useSocialRelays();
  const tagged = useLiveSocialEvents(relays, tag ? [{ kinds: [NOTE], '#t': [tag], limit: 80 }] : [], 160);
  const taggedPosts = useVisible(useUndeleted(tagged.events, relays));
  const source = tag ? taggedPosts : global.events;
  const loading = tag ? tagged.isLoading : global.isLoading;
  const notes = useMemo(() => source.filter(event => event.kind === NOTE), [source]);
  const posts = useMemo(() => notes.filter(event => {
    if (!tag && needle && !event.content.toLowerCase().includes(needle)) return false;
    return selected !== 'media' || (!contentWarning(event) && (event.tags.some(t => t[0] === 'imeta' && t.some(v => /^m (image|video)\//.test(v))) ||
      tokenize(event.content).some(p => p.type === 'url' && (p.media === 'image' || p.media === 'video'))));
  }), [notes, tag, needle, selected]);
  const topics = useMemo(() => recentTopics(notes.filter(e => !contentWarning(e))).filter(t => t.includes(needle.replace(/^#/, ''))), [notes, needle]);

  return <>
    <SocialHeader>
      <div className="space-y-3 px-4 pt-4 sm:px-6"><h1 className="font-display text-xl font-bold">Explore</h1>
        <DiscoverySearch key={query} initial={query} section={selected} />
      </div>
      <nav aria-label="Explore categories" className="mt-2 flex gap-1 px-3 sm:gap-4 sm:px-5">
        {Object.entries(views).map(([key, label]) => {
          const next = new URLSearchParams(params);
          if (key === 'posts') next.delete('view'); else next.set('view', key);
          return <Link key={key} to={{ pathname: '/social/explore', search: next.toString() }} aria-current={key === selected ? 'page' : undefined}
            className={cn('border-b-2 border-transparent px-2 py-3 text-sm font-semibold text-muted-foreground hover:text-foreground', key === selected && 'border-primary text-foreground')}>{label}</Link>;
        })}
      </nav>
    </SocialHeader>
    <section key={selected} aria-label={views[selected as keyof typeof views]} className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
      {selected === 'people' || selected === 'topics' ? (
        loading && !notes.length ? <Skeleton aria-label="Loading recent activity" className="m-5 h-20" /> :
        selected === 'people' ? <ActivePeople events={notes} query={tag ? '' : needle} /> :
        topics.length ? <div className="p-5"><TopicLinks topics={topics.slice(0, 80)} /></div> : <FeedEmpty>No matching topics in recent posts.</FeedEmpty>
      ) : <FeedList events={posts} loading={loading} hasMore={!query && selected === 'posts' && !!global.hasNextPage}
        loadingMore={global.isFetchingNextPage} onMore={() => { if (global.hasNextPage && !global.isFetchingNextPage) void global.fetchNextPage(); }}
        empty={<FeedEmpty>{selected === 'media' ? 'No matching photos or videos in recent posts.' : 'No matching recent posts.'}</FeedEmpty>} />}
    </section>
  </>;
}
