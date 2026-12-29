import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { nip19 } from 'nostr-tools';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';

import { lazy, Suspense } from 'react';

import { PageLoading } from '@/components/PageLoading';
import { OpenWith, UnknownEvent } from '@/components/social/OpenWith';
import { FeedEmpty } from '@/components/social/FeedList';
import { PostSkeleton } from '@/components/social/PostCard';
import { SocialLayout } from '@/components/social/SocialLayout';
import { useLibraryItem } from '@/hooks/useLibrary';
import { noteQueryKey, useSocialRelays } from '@/hooks/useSocial';
import { PostFrame, PostPage } from './social/PostPage';
import { ArticlePage } from './social/ArticlePage';
import { BadgePage } from './social/BadgePage';
import PeoplePage from './social/PeoplePage';
import NotFound from './NotFound';
import { ProfilePage } from './ProfilePage';

import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { nip05Owner } from '@/lib/nip05';
import { articleRelayHints } from '@/lib/social/articles';
import { DATE_EVENT, TIME_EVENT } from '@/lib/social/calendar';
import { COMMUNITY } from '@/lib/social/communities';
import { isLibraryKind } from '@/lib/social/library';
import { LISTING } from '@/lib/social/market';
import { GROUP_META, groupRelay, groupRoute, isGroupId } from '@/lib/social/relayGroups';
import { LIVE_EVENT } from '@/lib/social/live';
import { SHORT_VIDEO_ADDRESSABLE, VIDEO_ADDRESSABLE } from '@/lib/social/media';
import { isPack, latestByAddress, PEOPLE_LIST } from '@/lib/social/lists';
import { PROFILE_THEME } from '@/lib/social/themes';
import { queryRelays } from '@/lib/social/queryRelays';

const EmojiPackPermalink = lazy(() => import('./EmojiPacksPage').then(module => ({ default: module.EmojiPackPermalink })));
const ListPage = lazy(() => import('./social/ListsPage').then(module => ({ default: module.ListPage })));
const CommunityPage = lazy(() => import('./social/CommunitiesPage').then(module => ({ default: module.CommunityPage })));
const LiveStreamPage = lazy(() => import('./social/LivePage').then(module => ({ default: module.LiveStreamPage })));
const AddressableVideoPage = lazy(() => import('./social/MediaPage').then(module => ({ default: module.AddressableVideoPage })));
const CalendarEventPage = lazy(() => import('./social/EventsPage').then(module => ({ default: module.CalendarEventPage })));
const ListingPage = lazy(() => import('./social/MarketPage').then(module => ({ default: module.ListingPage })));

/** A Nostr address (NIP-05) in place of a code: /name@site.com */
const NOSTR_ADDRESS = /^[a-z0-9._-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

export function NIP19Page() {
  const { nip19: identifier } = useParams<{ nip19: string }>();
  const [params] = useSearchParams();

  if (!identifier) {
    return <NotFound />;
  }

  let decoded;
  try {
    decoded = nip19.decode(identifier);
  } catch {
    return NOSTR_ADDRESS.test(identifier) ? <AddressProfile key={identifier} address={identifier.toLowerCase()} /> : <NotFound />;
  }

  switch (decoded.type) {
    case 'npub':
    case 'nprofile': {
      const pubkey = decoded.type === 'npub' ? decoded.data : decoded.data.pubkey;
      const list = params.get('list');
      return list === 'following' || list === 'followers'
        ? <SocialLayout><PeoplePage pubkey={pubkey} /></SocialLayout>
        : <ProfilePage pubkey={pubkey} />;
    }

    case 'note':
      return (
        <SocialLayout>
          <PostPage id={decoded.data} />
        </SocialLayout>
      );

    case 'nevent':
      return (
        <SocialLayout>
          <PostPage id={decoded.data.id} relays={decoded.data.relays} />
        </SocialLayout>
      );

    case 'naddr':
      if (decoded.data.kind === 30030) {
        return <SocialLayout><Suspense fallback={<PageLoading />}><EmojiPackPermalink {...decoded.data} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === 30023) {
        return <SocialLayout><ArticlePage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></SocialLayout>;
      }
      if (decoded.data.kind === PEOPLE_LIST || isPack(decoded.data.kind)) {
        return <SocialLayout><Suspense fallback={<PageLoading />}><ListPage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} kind={decoded.data.kind} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === COMMUNITY) {
        return <SocialLayout><Suspense fallback={<PageLoading />}><CommunityPage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === GROUP_META) {
        // A relay group's code: its relay comes with it, and maybe an invite (?invite=).
        const relay = groupRelay(decoded.data.relays?.[0]);
        const id = decoded.data.identifier;
        if (relay && isGroupId(id)) return <Navigate replace to={groupRoute({ relay, id }, params.get('invite') ?? undefined)} />;
      }
      if (decoded.data.kind === LIVE_EVENT) {
        return <SocialLayout><Suspense fallback={<PageLoading />}><LiveStreamPage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === VIDEO_ADDRESSABLE || decoded.data.kind === SHORT_VIDEO_ADDRESSABLE) {
        return <SocialLayout><Suspense fallback={<PageLoading />}><AddressableVideoPage kind={decoded.data.kind} pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === DATE_EVENT || decoded.data.kind === TIME_EVENT) {
        return <SocialLayout><Suspense fallback={<PageLoading />}><CalendarEventPage kind={decoded.data.kind} pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === LISTING) {
        return <SocialLayout><Suspense fallback={<PageLoading />}><ListingPage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === PROFILE_THEME) return <ProfilePage pubkey={decoded.data.pubkey} />;
      if (decoded.data.kind === 30009) {
        return <SocialLayout><BadgePage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></SocialLayout>;
      }
      if (isLibraryKind(decoded.data.kind)) {
        return <SocialLayout><LibraryItemPage key={identifier} {...decoded.data} /></SocialLayout>;
      }
      return <ExternalContent {...decoded.data} code={identifier} />;

    default:
      return <NotFound />;
  }
}

/** The profile a Nostr address belongs to, as the address's own site says. */
function AddressProfile({ address }: { address: string }) {
  const owner = useQuery({ queryKey: ['nip05-owner', address], queryFn: () => nip05Owner(address), staleTime: 5 * 60_000 });
  if (owner.isPending) return <SocialLayout><PageLoading /></SocialLayout>;
  return owner.data ? <ProfilePage pubkey={owner.data} /> : <NotFound />;
}

/** A Library item by its address: its newest version, with the talk around it. */
function LibraryItemPage({ kind, pubkey, identifier, relays }: { kind: number; pubkey: string; identifier: string; relays?: string[] }) {
  const item = useLibraryItem({ kind, pubkey, identifier }, relays);
  const client = useQueryClient();
  const social = useSocialRelays();
  const event = item.data;
  if (item.isPending) return <PostFrame title={t('Library')}><PostSkeleton /></PostFrame>;
  if (!event) return <PostFrame title={t('Library')}><FeedEmpty>{t('Not found on your relays.')}</FeedEmpty></PostFrame>;
  // The post page finds it by id; it is here already.
  const key = noteQueryKey(event.id, uniqueRelays([...articleRelayHints(relays ?? []), ...social]));
  if (!client.getQueryData(key)) client.setQueryData(key, event);
  return <PostPage key={event.id} id={event.id} relays={relays} />;
}

/** Other addressable kinds: what they say about themselves, and the apps that open them. */
function ExternalContent({ kind, pubkey, identifier, relays = [], code }: { kind: number; pubkey: string; identifier: string; relays?: string[]; code: string }) {
  const { nostr } = useNostr();
  const sources = uniqueRelays([...articleRelayHints(relays), ...useSocialRelays()]);
  const { data: event, isLoading } = useQuery({
    queryKey: ['social', 'addressable', kind, pubkey, identifier, sources],
    staleTime: 60_000,
    queryFn: async ({ signal }) => latestByAddress(
      (await queryRelays(nostr, sources, [{ kinds: [kind], authors: [pubkey], '#d': [identifier], limit: 5 }], signal)).filter((item) => item.pubkey === pubkey),
    )[0] ?? null,
  });
  return (
    <SocialLayout>
      <PostFrame title={t('Nostr event')}>
        {isLoading ? <PostSkeleton /> : event ? <UnknownEvent event={event} relays={articleRelayHints(relays)} /> : <OpenWith kind={kind} entity={{ type: 'naddr', code }} />}
      </PostFrame>
    </SocialLayout>
  );
}
