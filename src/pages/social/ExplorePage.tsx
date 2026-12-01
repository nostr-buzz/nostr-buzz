import type { NostrEvent } from '@nostrify/nostrify';
import { useSeoMeta } from '@unhead/react';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { DiscoverySearch, ProfileSearchLink, TopicLinks } from '@/components/social/Discovery';
import { FeedEmpty, FeedList } from '@/components/social/FeedList';
import { FollowButton } from '@/components/social/FollowButton';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Skeleton } from '@/components/ui/skeleton';
import { type ContactProfile, useContactProfiles } from '@/hooks/useContactProfiles';
import { useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useFeed, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { useProfileSearch } from '@/hooks/useProfileSearch';
import { tokenize } from '@/lib/messageParts';
import { contentWarning, NOTE, recentTopics } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

const views = { posts: 'Posts', people: 'People', media: 'Media', topics: 'Topics' } as const;

function PeopleResults({ people }: { people: ContactProfile[] }) {
  return <ul className="divide-y">{people.map(person =>
    <li key={person.pubkey} className="flex items-center gap-3 px-4 py-3 sm:px-6">
      <ProfileSearchLink {...person} />
      <FollowButton pubkey={person.pubkey} icon={false} className="h-9" />
    </li>)}</ul>;
}

function ActivePeople({ events }: { events: NostrEvent[] }) {
  const keys = useMemo(() => [...new Set(events.map(event => event.pubkey))].slice(0, 60), [events]);
  const profiles = useContactProfiles(keys);
  if (!keys.length) return <FeedEmpty>No people in recent activity.</FeedEmpty>;
  return <PeopleResults people={profiles.data ?? keys.map(pubkey => ({ pubkey }))} />;
}

function SearchPeople({ query }: { query: string }) {
  const search = useProfileSearch(query);
  if (search.data?.length) return <PeopleResults people={search.data} />;
  if (search.isFetching) return <Skeleton aria-label="Searching profiles" className="m-5 h-16" />;
  if (search.isError) return <FeedEmpty><p>Couldn’t reach the search relays.</p>
    <button type="button" onClick={() => void search.refetch()} className="mt-2 rounded-lg px-3 py-2 font-semibold text-foreground underline">Try again</button>
  </FeedEmpty>;
  return <FeedEmpty>No matching profiles found on the search relays.</FeedEmpty>;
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
        <DiscoverySearch key={query + selected} initial={query} section={params.has('view') ? selected : undefined} />
      </div>
      <nav aria-label="Explore categories" className="mt-2 flex gap-1 px-3 sm:gap-4 sm:px-5">
        {Object.entries(views).map(([key, label]) => {
          const next = new URLSearchParams(params);
          next.set('view', key);
          return <Link key={key} to={{ pathname: '/social/explore', search: next.toString() }} aria-current={key === selected ? 'page' : undefined}
            className={cn('border-b-2 border-transparent px-2 py-3 text-sm font-semibold text-muted-foreground hover:text-foreground', key === selected && 'border-primary text-foreground')}>{label}</Link>;
        })}
      </nav>
    </SocialHeader>
    <section key={selected} aria-label={views[selected as keyof typeof views]} className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
      {selected === 'people' && query && !tag ? <SearchPeople query={query} /> : selected === 'people' || selected === 'topics' ? (
        loading && !notes.length ? <Skeleton aria-label="Loading recent activity" className="m-5 h-20" /> :
        selected === 'people' ? <ActivePeople events={notes} /> :
        topics.length ? <div className="p-5"><TopicLinks topics={topics.slice(0, 80)} /></div> : <FeedEmpty>No matching topics in recent posts.</FeedEmpty>
      ) : <FeedList events={posts} loading={loading} hasMore={!query && selected === 'posts' && !!global.hasNextPage}
        loadingMore={global.isFetchingNextPage} onMore={() => { if (global.hasNextPage && !global.isFetchingNextPage) void global.fetchNextPage(); }}
        empty={<FeedEmpty>{selected === 'media' ? 'No matching photos or videos in recent posts.' : 'No matching recent posts.'}</FeedEmpty>} />}
    </section>
  </>;
}
