import type { NostrFilter } from '@nostrify/nostrify';
import { useQuery } from '@tanstack/react-query';
import { useSeoMeta } from '@unhead/react';
import { AppWindow, ExternalLink, Globe, Info, MapPin, Server } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';

import { HeaderBack } from '@/components/HeaderBack';
import { SiteIcon } from '@/components/media/SiteIcon';
import { BlobImage } from '@/components/media/BlobMedia';
import { RelayInfoDialog } from '@/components/RelayInfoDialog';
import { AddRelayButton } from '@/components/settings/RelayTools';
import { FeedEmpty, FeedList } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { useBack } from '@/hooks/useBack';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFilterFeed } from '@/hooks/useFilterFeed';
import { decodeGeohash, osmLink } from '@/lib/geohash';
import { t } from '@/lib/i18n';
import { peopleAtSite } from '@/lib/nip05';
import { relayInfoQuery } from '@/lib/relayInfo';
import { APP_RELAYS, readSource, relayHost, type Source, sourceFilter } from '@/lib/social/sources';
import { peopleCount } from '@/lib/social/lists';
import NotFound from '@/pages/NotFound';

const POSTS: NostrFilter = { kinds: [1, 20, 21, 22, 1068, 1222, 11, 30023, 36787] };

/** The posts of one relay, one site's people, one app or one place. */
export function SourcePage() {
  const { type, value } = useParams<{ type: string; value: string }>();
  const source = useMemo(() => readSource(type, value), [type, value]);
  return source ? <SourceFeed key={`${source.type}:${source.value}`} source={source} /> : <NotFound />;
}

function placeName(hash: string): string {
  const { lat, lon } = decodeGeohash(hash)!;
  return `${Math.abs(lat).toFixed(2)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(2)}° ${lon < 0 ? 'W' : 'E'}`;
}

function SourceFeed({ source }: { source: Source }) {
  const back = useBack('/social');
  const { user } = useCurrentUser();
  const [about, setAbout] = useState(false);
  const { type, value } = source;
  const relay = type === 'relay' ? value : undefined;
  const info = useQuery({ ...relayInfoQuery(relay ?? ''), enabled: !!relay }).data;
  const people = useQuery({ queryKey: ['site-people', value], enabled: type === 'site', staleTime: 60 * 60_000, queryFn: ({ signal }) => peopleAtSite(value, signal) });
  const filter = useMemo((): NostrFilter | undefined => {
    const base = sourceFilter(source, people.data);
    return base && { ...POSTS, ...base };
  }, [source, people.data]);
  const only = useMemo(() => relay ? [relay] : type === 'app' ? APP_RELAYS : undefined, [relay, type]);
  const feed = useFilterFeed(filter, user?.pubkey, undefined, !!filter, only);
  const host = relay ? relayHost(relay) : value;
  const name = relay ? info?.name ?? host : type === 'place' ? placeName(value) : value;
  const line = relay ? info?.name && host : type === 'site' ? people.data?.length ? peopleCount(people.data.length) : undefined : type === 'app' ? t('Posts made with this app') : t('Posts from around here');
  const Icon = type === 'relay' ? Server : type === 'site' ? Globe : type === 'app' ? AppWindow : MapPin;
  useSeoMeta({ title: `${name} · nostr.buzz` });

  return (
    <>
      <SocialHeader>
        <div className="flex min-h-14 items-center gap-2 px-2 py-1">
          <HeaderBack onClick={back} />
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-xl bg-muted text-muted-foreground [&_svg]:size-5">
            {info?.icon ? <BlobImage src={info.icon} variant="avatar" className="size-full" imgClassName="size-full object-cover" fallback={<Icon />} />
              : type === 'site' ? <SiteIcon url={`https://${value}`} /> : <Icon />}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <h1 className="truncate font-display text-lg font-bold" dir="auto">{name}</h1>
            {line && <p className="truncate text-sm text-muted-foreground"><bdi>{line}</bdi></p>}
          </div>
          {relay && <Button variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11" aria-label={t('About this relay')} title={t('About this relay')} onClick={() => setAbout(true)}><Info /></Button>}
          {type === 'site' && <Button asChild variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11"><a href={`https://${value}`} target="_blank" rel="noopener noreferrer nofollow" aria-label={t('Open site')} title={t('Open site')}><ExternalLink /></a></Button>}
          {type === 'place' && <Button asChild variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11"><a href={osmLink(decodeGeohash(value)!, 12)} target="_blank" rel="noopener noreferrer nofollow" aria-label={t('Map')} title={t('Map')}><MapPin /></a></Button>}
        </div>
        {relay && user && <div className="flex px-4 pb-3"><AddRelayButton relay={relay} /></div>}
      </SocialHeader>
      <FeedList
        events={feed.events}
        loading={feed.isLoading || (type === 'site' && people.isLoading)}
        hasMore={feed.hasNextPage}
        loadingMore={feed.isFetchingNextPage}
        onMore={() => void feed.fetchNextPage()}
        onRefresh={() => type === 'site' && !people.data?.length ? people.refetch() : feed.refetch()}
        failed={feed.isError || people.isError}
        empty={<FeedEmpty>{type === 'site' && !people.isError ? t('This site names nobody who posted.') : relay ? t('This relay shows no posts.') : t('Nothing here yet.')}</FeedEmpty>}
      />
      {about && relay && <RelayInfoDialog relay={relay} onClose={() => setAbout(false)} />}
    </>
  );
}
