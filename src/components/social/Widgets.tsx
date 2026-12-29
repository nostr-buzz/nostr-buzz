import { BookOpen, CalendarDays, CloudSun, Flame, Image, type LucideIcon, Plus, Radio, RotateCcw, Sparkles, TrendingUp, Trophy, UserPlus } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { MediaTiles } from '@/components/social/MediaTiles';
import { OrderList } from '@/components/social/OrderList';
import { WidgetCard } from '@/components/social/WidgetCard';
import { HotPosts, TrendingNow, WhoToFollow } from '@/components/social/WhoToFollow';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { StationNow } from '@/components/social/library/WeatherView';
import { useArticles } from '@/hooks/useArticles';
import { useCalendarEvents } from '@/hooks/useCalendar';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useLiveStreams } from '@/hooks/useLive';
import { useSortedFeed } from '@/hooks/useSortedFeed';
import { locale, t, tf } from '@/lib/i18n';
import { articleCoordinate, articleRoute } from '@/lib/social/articles';
import { calendarRoute, startsLocal } from '@/lib/social/calendar';
import { addressRoute } from '@/lib/social/library';
import { liveRoute } from '@/lib/social/live';
import { mediaTiles } from '@/lib/social/mediaTiles';
import { contentWarning } from '@/lib/social/notes';
import { WEATHER_STATION } from '@/lib/social/weather';
import { readWidgets, type WidgetId, WIDGETS, writeWidgets } from '@/lib/social/widgets';

const ROW = 'flex items-center gap-3 rounded-xl px-2 py-2 no-underline motion-safe:transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

function PhotosWidget() {
  const { events, isLoading } = useSortedFeed('photos');
  const tiles = useMemo(() => {
    // One of each post, so nine posts stand here rather than one album.
    const seen = new Set<string>();
    return mediaTiles(events.filter((event) => contentWarning(event) === undefined))
      .filter((tile) => (!tile.video || tile.poster) && !seen.has(tile.event.id) && seen.add(tile.event.id)).slice(0, 9);
  }, [events]);
  return <WidgetCard title={t('Photos')} icon={Image} more="/social/media" loading={isLoading} empty={t('Nothing here right now.')}>
    {tiles.length > 0 && <MediaTiles tiles={tiles} square />}
  </WidgetCard>;
}

function LiveWidget() {
  const { lists, isLoading } = useLiveStreams();
  const live = lists?.live.slice(0, 4) ?? [];
  return <WidgetCard title={t('Live')} icon={Radio} more="/social/live" loading={isLoading} empty={t('Nobody is live right now.')}>
    {live.length > 0 && <ul className="-mx-2">{live.map((stream) => (
      <li key={stream.coordinate}>
        <Link to={liveRoute(stream)} className={ROW}>
          <UserAvatar pubkey={stream.host} className="size-10 shrink-0 ring-2 ring-red-600" />
          <span className="min-w-0 flex-1">
            <span dir="auto" className="block truncate text-sm font-semibold">{stream.title}</span>
            <AuthorName pubkey={stream.host} className="block truncate text-xs text-muted-foreground" />
          </span>
        </Link>
      </li>
    ))}</ul>}
  </WidgetCard>;
}

function EventsWidget() {
  const { lists, relays, isLoading } = useCalendarEvents('everyone');
  const next = lists?.upcoming.slice(0, 4) ?? [];
  return <WidgetCard title={t('Events')} icon={CalendarDays} more="/social/events" loading={isLoading} empty={t('No events coming up.')}>
    {next.length > 0 && <ul className="-mx-2">{next.map((event) => {
      const starts = new Date(startsLocal(event) * 1000);
      return (
        <li key={event.event.id}>
          <Link to={calendarRoute(event, relays)} className={ROW}>
            <span className="flex w-10 shrink-0 flex-col items-center rounded-lg bg-muted py-1">
              <span className="text-[10px] font-bold text-amber-700 uppercase dark:text-amber-400">{new Intl.DateTimeFormat(locale(), { month: 'short' }).format(starts)}</span>
              <span className="text-base leading-none font-bold tabular-nums">{new Intl.DateTimeFormat(locale(), { day: 'numeric' }).format(starts)}</span>
            </span>
            <span dir="auto" className="line-clamp-2 min-w-0 flex-1 text-sm font-semibold">{event.title}</span>
          </Link>
        </li>
      );
    })}</ul>}
  </WidgetCard>;
}

function ArticlesWidget() {
  const { articles, isLoading } = useArticles();
  const newest = articles.slice(0, 4);
  return <WidgetCard title={t('Reads')} icon={BookOpen} more="/social/reads" loading={isLoading} empty={t('Nothing here right now.')}>
    {newest.length > 0 && <ul className="-mx-2">{newest.map((article) => (
      <li key={articleCoordinate(article)}>
        <Link to={articleRoute(article)} className={ROW}>
          <span className="min-w-0 flex-1">
            <span dir="auto" className="line-clamp-2 text-sm leading-5 font-semibold">{article.title}</span>
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <AuthorName pubkey={article.event.pubkey} className="min-w-0 truncate" /><span aria-hidden="true">·</span>
              <RelativeTime seconds={article.event.created_at} short interactive={false} className="shrink-0" />
            </span>
          </span>
        </Link>
      </li>
    ))}</ul>}
  </WidgetCard>;
}

function WeatherWidget() {
  const station = useChatSettings().settings.weatherStation;
  return <WidgetCard title={t('Weather')} icon={CloudSun} more="/social/library/weather" empty={t('Choose a station.')}>
    {station && <Link to={addressRoute({ kind: WEATHER_STATION, pubkey: station, identifier: '' })} className="block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"><StationNow pubkey={station} /></Link>}
  </WidgetCard>;
}

/** A chosen part of the side column. The ranking of supporters belongs to the column itself. */
export function Widget({ id }: { id: Exclude<WidgetId, 'supporters'> }) {
  switch (id) {
    case 'follow': return <WhoToFollow />;
    case 'trending': return <TrendingNow />;
    case 'hot': return <HotPosts />;
    case 'rising': return <HotPosts sort="rising" />;
    case 'photos': return <PhotosWidget />;
    case 'live': return <LiveWidget />;
    case 'events': return <EventsWidget />;
    case 'articles': return <ArticlesWidget />;
    case 'weather': return <WeatherWidget />;
  }
}

const NAMES: Record<WidgetId, { icon: LucideIcon; label: () => string }> = {
  supporters: { icon: Trophy, label: () => t('Top 100 supporters') },
  follow: { icon: UserPlus, label: () => t('Who to follow') },
  trending: { icon: Flame, label: () => t('Trending') },
  hot: { icon: Sparkles, label: () => t('Hot') },
  rising: { icon: TrendingUp, label: () => t('Rising') },
  photos: { icon: Image, label: () => t('Photos') },
  live: { icon: Radio, label: () => t('Live') },
  events: { icon: CalendarDays, label: () => t('Events') },
  articles: { icon: BookOpen, label: () => t('Reads') },
  weather: { icon: CloudSun, label: () => t('Weather') },
};

function WidgetName({ id }: { id: WidgetId }) {
  const { icon: Icon, label } = NAMES[id];
  return <span className="flex min-w-0 flex-1 items-center gap-3 font-medium">
    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-amber-700 dark:text-amber-400"><Icon className="size-4" /></span>
    <span className="truncate">{label()}</span>
  </span>;
}

/** Choose what stands beside Home, and in which order. Changes show behind the dialog at once. */
export function WidgetsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { settings, updateSettings } = useChatSettings();
  const chosen = readWidgets(settings.sideWidgets);
  const others = WIDGETS.filter((id) => !chosen.includes(id));
  const save = (ids: WidgetId[]) => updateSettings({ sideWidgets: writeWidgets(ids) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Side column')}</DialogTitle>
          <DialogDescription>{t('Choose what stands beside Home.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {chosen.length > 0 && <OrderList items={chosen.map((id) => ({ key: id, name: NAMES[id].label() }))} label={t('Shown')}
            render={({ key }) => <WidgetName id={key} />} onOrder={(items) => save(items.map(({ key }) => key))} onRemove={(item) => save(chosen.filter((id) => id !== item.key))} />}
          {others.length > 0 && <ul aria-label={t('Add')} className="divide-y px-3">
            {others.map((id) => (
              <li key={id} className="flex min-h-14 items-center gap-3">
                <WidgetName id={id} />
                <Button type="button" variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11" aria-label={tf('Add {name}', { name: NAMES[id].label() })} onClick={() => save([...chosen, id])}><Plus /> {t('Add')}</Button>
              </li>
            ))}
          </ul>}
          {chosen.length > 0 && <Button type="button" variant="ghost" className="w-full rounded-full" onClick={() => save([])}><RotateCcw /> {t('Back to usual')}</Button>}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
