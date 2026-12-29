import type { NostrEvent } from '@nostrify/nostrify';
import { CloudSun, MapPin } from 'lucide-react';

import { RelativeTime } from '@/components/RelativeTime';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useReadings } from '@/hooks/useWeather';
import { t } from '@/lib/i18n';
import { mapLink, parseLibraryItem } from '@/lib/social/library';
import { readWidgets, writeWidgets } from '@/lib/social/widgets';
import { type Measure, sensorLabel, showMeasure } from '@/lib/social/weather';

/** How one number went over the last day. */
function Line({ list }: { list: readonly Measure[] }) {
  if (list.length < 3) return null;
  const [from, to] = [list[0].at, list[list.length - 1].at];
  const values = list.map(({ value }) => value);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const points = list.map(({ at, value }) => `${(((at - from) / Math.max(1, to - from)) * 100).toFixed(1)},${(26 - ((value - low) / Math.max(0.1, high - low)) * 22).toFixed(1)}`).join(' ');
  return (
    <div className="mt-3">
      <svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true" className="h-14 w-full"><polyline points={points} fill="none" stroke="var(--color-primary)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" /></svg>
      <p className="mt-1 text-xs text-muted-foreground tabular-nums">{t('Last day')} · {showMeasure({ type: list[0].type, value: low })} - {showMeasure({ type: list[0].type, value: high })}</p>
    </div>
  );
}

/** What a station reads now: the first number large, the others in a row. */
export function StationNow({ pubkey, chart }: { pubkey: string; chart?: boolean }) {
  const { data, isLoading } = useReadings(pubkey);
  if (isLoading) return <div role="status" aria-label={t('Loading')} className="space-y-2"><Skeleton className="h-9 w-28" /><Skeleton className="h-4 w-full" /></div>;
  if (!data?.now.length) return <p className="text-sm text-muted-foreground">{t('No readings right now.')}</p>;
  const [first, ...others] = data.now;
  return (
    <div>
      <p className="font-display text-4xl leading-none font-extrabold tabular-nums"><bdi>{showMeasure(first)}</bdi></p>
      <p className="mt-1 text-sm text-muted-foreground">{sensorLabel(first.type)} · <RelativeTime seconds={first.at} short /></p>
      {others.length > 0 && <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">{others.slice(0, chart ? 12 : 4).map((measure) => (
        <div key={measure.type} className="flex min-w-0 items-baseline justify-between gap-2"><dt className="truncate text-muted-foreground">{sensorLabel(measure.type)}</dt><dd className="shrink-0 font-medium tabular-nums"><bdi>{showMeasure(measure)}</bdi></dd></div>
      ))}</dl>}
      {chart && <Line list={data.history.get(first.type) ?? []} />}
    </div>
  );
}

/** A station's own page: its readings, and showing it beside Home. */
export function StationView({ event }: { event: NostrEvent }) {
  const { user } = useCurrentUser();
  const { settings, updateSettings } = useChatSettings();
  const shown = settings.weatherStation === event.pubkey && readWidgets(settings.sideWidgets).includes('weather');
  const place = parseLibraryItem(event)?.place;
  const toggle = () => {
    const others = readWidgets(settings.sideWidgets).filter((id) => id !== 'weather');
    updateSettings(shown ? { weatherStation: '', sideWidgets: writeWidgets(others) }
      // The usual column has no list of its own yet: weather joins what it shows.
      : { weatherStation: event.pubkey, sideWidgets: writeWidgets(['weather', ...(others.length ? others : ['follow', 'trending'] as const)]) });
  };
  return (
    <div className="mt-4 rounded-2xl border p-4">
      <StationNow pubkey={event.pubkey} chart />
      <div className="mt-4 flex flex-wrap gap-2">
        {user && <Button type="button" variant={shown ? 'outline' : 'default'} size="sm" className="rounded-full pointer-coarse:h-11" onClick={toggle}><CloudSun /> {shown ? t('Remove from the side column') : t('Show beside Home')}</Button>}
        {place && <Button asChild variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11"><a href={mapLink(place)} target="_blank" rel="noopener noreferrer"><MapPin /> {t('Map')}</a></Button>}
      </div>
    </div>
  );
}
