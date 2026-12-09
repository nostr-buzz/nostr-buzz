import { ExternalLink } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';

import { lazy, Suspense } from 'react';

import { BeeMark } from '@/components/brand/Brand';
import { SocialLayout } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { PostPage } from './social/PostPage';
import { ArticlePage } from './social/ArticlePage';
import { BadgePage } from './social/BadgePage';
import PeoplePage from './social/PeoplePage';
import NotFound from './NotFound';
import { ProfilePage } from './ProfilePage';

import { t } from '@/lib/i18n';
import { DATE_EVENT, TIME_EVENT } from '@/lib/social/calendar';
import { COMMUNITY } from '@/lib/social/communities';
import { LISTING } from '@/lib/social/market';
import { GROUP_META, groupRelay, groupRoute, isGroupId } from '@/lib/social/relayGroups';
import { LIVE_EVENT } from '@/lib/social/live';
import { SHORT_VIDEO_ADDRESSABLE, VIDEO_ADDRESSABLE } from '@/lib/social/media';
import { isPack, PEOPLE_LIST } from '@/lib/social/lists';

const EmojiPackPermalink = lazy(() => import('./EmojiPacksPage').then(module => ({ default: module.EmojiPackPermalink })));
const ListPage = lazy(() => import('./social/ListsPage').then(module => ({ default: module.ListPage })));
const CommunityPage = lazy(() => import('./social/CommunitiesPage').then(module => ({ default: module.CommunityPage })));
const LiveStreamPage = lazy(() => import('./social/LivePage').then(module => ({ default: module.LiveStreamPage })));
const AddressableVideoPage = lazy(() => import('./social/MediaPage').then(module => ({ default: module.AddressableVideoPage })));
const CalendarEventPage = lazy(() => import('./social/EventsPage').then(module => ({ default: module.CalendarEventPage })));
const ListingPage = lazy(() => import('./social/MarketPage').then(module => ({ default: module.ListingPage })));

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
    return <NotFound />;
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
        return <SocialLayout><Suspense fallback={<p role="status" className="p-4">{t('Loading')}</p>}><EmojiPackPermalink {...decoded.data} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === 30023) {
        return <SocialLayout><ArticlePage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></SocialLayout>;
      }
      if (decoded.data.kind === PEOPLE_LIST || isPack(decoded.data.kind)) {
        return <SocialLayout><Suspense fallback={<p role="status" className="p-4">{t('Loading')}</p>}><ListPage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} kind={decoded.data.kind} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === COMMUNITY) {
        return <SocialLayout><Suspense fallback={<p role="status" className="p-4">{t('Loading')}</p>}><CommunityPage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === GROUP_META) {
        // A relay group's code: its relay comes with it, and maybe an invite (?invite=).
        const relay = groupRelay(decoded.data.relays?.[0]);
        const id = decoded.data.identifier;
        if (relay && isGroupId(id)) return <Navigate replace to={groupRoute({ relay, id }, params.get('invite') ?? undefined)} />;
      }
      if (decoded.data.kind === LIVE_EVENT) {
        return <SocialLayout><Suspense fallback={<p role="status" className="p-4">{t('Loading')}</p>}><LiveStreamPage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === VIDEO_ADDRESSABLE || decoded.data.kind === SHORT_VIDEO_ADDRESSABLE) {
        return <SocialLayout><Suspense fallback={<p role="status" className="p-4">{t('Loading')}</p>}><AddressableVideoPage kind={decoded.data.kind} pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === DATE_EVENT || decoded.data.kind === TIME_EVENT) {
        return <SocialLayout><Suspense fallback={<p role="status" className="p-4">{t('Loading')}</p>}><CalendarEventPage kind={decoded.data.kind} pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === LISTING) {
        return <SocialLayout><Suspense fallback={<p role="status" className="p-4">{t('Loading')}</p>}><ListingPage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></Suspense></SocialLayout>;
      }
      if (decoded.data.kind === 30009) {
        return <SocialLayout><BadgePage pubkey={decoded.data.pubkey} identifier={decoded.data.identifier} relays={decoded.data.relays} /></SocialLayout>;
      }
      return <ExternalContent identifier={identifier} />;

    default:
      return <NotFound />;
  }
}

/** Other addressable kinds can be opened in a general Nostr viewer. */
function ExternalContent({ identifier }: { identifier: string }) {
  return (
    <div className="chat-wallpaper flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-md rounded-3xl border bg-background p-8 text-center shadow-lg">
        <BeeMark className="mx-auto size-16" />
        <h1 className="mt-4 font-display text-2xl font-bold">{t('Nostr event')}</h1>
        <p className="mt-2 text-muted-foreground">{t('Open it in a Nostr viewer.')}</p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button asChild className="rounded-full">
            <a href={`https://njump.me/${encodeURIComponent(identifier)}`} target="_blank" rel="noopener noreferrer">
              <ExternalLink /> {t('Open on njump.me')}
            </a>
          </Button>
          <Button asChild variant="outline" className="rounded-full">
            <Link to="/">{t('Back to chats')}</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
