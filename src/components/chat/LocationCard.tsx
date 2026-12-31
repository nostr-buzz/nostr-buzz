import { ArrowUpRight } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';

import { useChatSettings } from '@/hooks/useChatSettings';
import type { LatLon } from '@/lib/geohash';
import { locale, t, tf } from '@/lib/i18n';
import { formatCoordinates, tilesAround } from '@/lib/location';
import { cn } from '@/lib/utils';

/** Map size in the card, in CSS px (fixed, so tiles line up whatever the text size). */
const WIDTH = 256;
const HEIGHT = 144;
const CARD_ZOOM = 15;

/**
 * The pin that marks a place: its tip is the exact spot. Place it in a zero-size box at that spot.
 * `lifted` raises it while the map under it moves.
 */
export function PlacePin({ lifted = false }: { lifted?: boolean }) {
  return (
    <span aria-hidden="true" className="pointer-events-none relative block size-0">
      <span className={cn('absolute -top-1 -left-2 block h-2 w-4 rounded-[50%] bg-black/40 blur-[1px] transition duration-150 motion-reduce:transition-none',
        lifted && 'scale-75 opacity-50')} />
      <svg viewBox="0 0 36 46" className={cn('absolute -top-[45px] -left-[18px] h-[46px] w-9 drop-shadow-md transition-transform duration-150 motion-reduce:transition-none',
        lifted && '-translate-y-2')}>
        <path d="M18 45S34 28.5 34 17A16 16 0 1 0 2 17c0 11.5 16 28 16 28Z" fill="#fbbf24" stroke="#1c1917" strokeOpacity=".3" strokeWidth="1.5" />
        <circle cx="18" cy="17" r="6" fill="#ffffff" />
      </svg>
    </span>
  );
}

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

/** A drawn map, for when map pictures are off or can't load: nothing is fetched. */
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

/** The real map around a place: OpenStreetMap tiles, loaded like a link preview. */
function TileMap({ place, onFail }: { place: LatLon; onFail(): void }) {
  const tiles = tilesAround(place, CARD_ZOOM, WIDTH, HEIGHT);
  return (
    <span aria-hidden="true" className="map-tiles absolute top-1/2 left-1/2 block -translate-x-1/2 -translate-y-1/2" style={{ width: WIDTH, height: HEIGHT }}>
      {tiles.map((tile) => (
        <img key={tile.key} src={tile.src} alt="" draggable={false} loading="lazy" decoding="async" referrerPolicy="strict-origin-when-cross-origin"
          onError={onFail} className="absolute max-w-none select-none" style={{ left: tile.left, top: tile.top, width: 256, height: 256 }} />
      ))}
    </span>
  );
}

/** The map part of a card. `children` stand at the place itself. */
export function PlaceMap({ place, children }: { place: LatLon; children: ReactNode }) {
  const { settings } = useChatSettings();
  const [failed, setFailed] = useState(false);
  return (
    <span className="relative block aspect-[16/9] overflow-hidden bg-muted">
      {settings.linkPreviews && !failed ? <TileMap place={place} onFail={() => setFailed(true)} /> : <MapSketch place={place} />}
      <span className="absolute top-1/2 left-1/2">{children}</span>
    </span>
  );
}

/** A shared location: a map with a pin, the coordinates, and a link that opens the map. */
export function LocationCard({ place, url, title = t('Location'), className }: { place: LatLon; url: string; title?: string; className?: string }) {
  const coordinates = formatCoordinates(place, locale());
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={tf('Location: {place}. Open map', { place: coordinates })}
      className={cn('block w-64 max-w-full overflow-hidden rounded-xl border bg-card text-start text-card-foreground transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring', className)}>
      <PlaceMap place={place}><PlacePin /></PlaceMap>
      <span className="flex items-center gap-2 px-3 py-2">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="block truncate text-xs text-muted-foreground tabular-nums"><bdi dir="ltr">{coordinates}</bdi></span>
        </span>
        <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 opacity-60 rtl:-scale-x-100" />
      </span>
    </a>
  );
}
