import { ArrowUpRight, MapPin } from 'lucide-react';
import { useMemo } from 'react';

import type { LatLon } from '@/lib/geohash';
import { locale, t, tf } from '@/lib/i18n';
import { formatCoordinates } from '@/lib/location';
import { cn } from '@/lib/utils';

/** A small repeatable random source, so each place always gets the same little map. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A drawn map: streets, a river and parks, different for every place. No map tiles are fetched,
 * so seeing a location tells no map server where anyone is.
 */
function MapSketch({ place }: { place: LatLon }) {
  const shapes = useMemo(() => {
    const random = seeded(Math.round((place.lat + 90) * 1e4) * 31 + Math.round((place.lon + 180) * 1e4));
    const across = (horizontal: boolean) => {
      const a = 20 + random() * (horizontal ? 140 : 280);
      const b = 20 + random() * (horizontal ? 140 : 280);
      return horizontal ? `M-10 ${a} L330 ${b}` : `M${a} -10 L${b} 190`;
    };
    const streets = [across(true), across(true), across(false), across(false), across(false)];
    const lanes = [across(true), across(false), across(false)];
    const y = 30 + random() * 120;
    const river = `M-20 ${y} C 80 ${y - 60 + random() * 120}, 220 ${y - 60 + random() * 120}, 340 ${30 + random() * 120}`;
    const parks = [0, 1].map(() => ({ x: random() * 260, y: random() * 130, width: 40 + random() * 50, height: 26 + random() * 30 }));
    return { streets, lanes, river, parks };
  }, [place.lat, place.lon]);

  return (
    <svg aria-hidden="true" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
      <rect width="320" height="180" className="fill-[#ebe6d8] dark:fill-[#23271f]" />
      {shapes.parks.map((park, index) => (
        <rect key={index} {...park} rx="10" className="fill-emerald-300/50 dark:fill-emerald-900/50" />
      ))}
      <path d={shapes.river} fill="none" strokeWidth="12" strokeLinecap="round" className="stroke-sky-300/80 dark:stroke-sky-900/80" />
      {shapes.lanes.map((path, index) => (
        <path key={index} d={path} fill="none" strokeWidth="3" className="stroke-white/80 dark:stroke-white/10" />
      ))}
      {shapes.streets.map((path, index) => (
        <path key={index} d={path} fill="none" strokeWidth="7" strokeLinecap="round" className="stroke-white dark:stroke-white/20" />
      ))}
    </svg>
  );
}

/** A shared location: a drawn map with a pin, the coordinates, and a link that opens the map. */
export function LocationCard({ place, url, accuracy, className }: { place: LatLon; url: string; accuracy?: number; className?: string }) {
  const coordinates = formatCoordinates(place, locale());
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={tf('Location: {place}. Open map', { place: coordinates })}
      className={cn('block w-64 max-w-full overflow-hidden rounded-xl border bg-card text-start text-card-foreground transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring', className)}>
      <span className="relative block aspect-[16/9] overflow-hidden">
        <MapSketch place={place} />
        <span aria-hidden="true" className="absolute top-1/2 left-1/2 grid -translate-x-1/2 -translate-y-1/2 place-items-center">
          <span className="absolute size-10 rounded-full bg-amber-400/40 motion-safe:animate-ping" />
          <span className="relative grid size-9 place-items-center rounded-full bg-amber-400 text-stone-900 shadow-md ring-4 ring-white/80 dark:ring-black/40">
            <MapPin className="size-5" />
          </span>
        </span>
      </span>
      <span className="flex items-center gap-2 px-3 py-2">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{t('Location')}</span>
          <span dir="ltr" className="block truncate text-xs text-muted-foreground tabular-nums">
            {coordinates}{accuracy !== undefined && ` · ±${new Intl.NumberFormat(locale()).format(Math.round(accuracy))} m`}
          </span>
        </span>
        <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 opacity-60" />
      </span>
    </a>
  );
}
