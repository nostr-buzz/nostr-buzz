/**
 * Places shared in chat. A location is sent as an ordinary map link, so every Nostr app can open
 * it; this one recognizes map links and draws them as a location card.
 */
import type { LatLon } from '@/lib/geohash';

function decimal(value: string | null | undefined): number {
  return value && /^-?\d{1,3}(?:\.\d+)?$/.test(value.trim()) ? Number(value) : Number.NaN;
}

function place(lat: number, lon: number): LatLon | undefined {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return undefined;
  return { lat, lon };
}

/** "35.6892,51.389" (also with a space) as a place. */
function pair(value: string | null | undefined): LatLon | undefined {
  const match = value?.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
  return match ? place(Number(match[1]), Number(match[2])) : undefined;
}

/** The place an OpenStreetMap, Google Maps or Apple Maps link points at, when it names one. */
export function mapLinkPlace(url: string): LatLon | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:') return undefined;
  const host = parsed.hostname.replace(/^www\./, '');
  const query = parsed.searchParams;
  if (host === 'openstreetmap.org' || host === 'osm.org') {
    if (query.has('mlat') || query.has('mlon')) return place(decimal(query.get('mlat')), decimal(query.get('mlon')));
    const map = parsed.hash.match(/map=\d+\/(-?[\d.]+)\/(-?[\d.]+)/);
    return map ? place(decimal(map[1]), decimal(map[2])) : undefined;
  }
  if (host === 'maps.google.com' || ((host === 'google.com' || /^google\.[a-z.]+$/.test(host)) && parsed.pathname.startsWith('/maps'))) {
    return pair(query.get('q')) ?? pair(query.get('query')) ?? pair(query.get('ll'))
      ?? pair(parsed.pathname.match(/@(-?[\d.]+,-?[\d.]+)/)?.[1]);
  }
  if (host === 'maps.apple.com') return pair(query.get('ll')) ?? pair(query.get('q')) ?? pair(query.get('sll'));
  return undefined;
}

/** The link sent for a place: OpenStreetMap with a marker, readable in any app. */
export function locationLink({ lat, lon }: LatLon): string {
  const latitude = lat.toFixed(5);
  const longitude = lon.toFixed(5);
  return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`;
}

/** "35.6892° N, 51.3890° E". */
export function formatCoordinates({ lat, lon }: LatLon, locale?: string): string {
  const number = new Intl.NumberFormat(locale, { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  return `${number.format(Math.abs(lat))}° ${lat >= 0 ? 'N' : 'S'}, ${number.format(Math.abs(lon))}° ${lon >= 0 ? 'E' : 'W'}`;
}

/** A message that is only a map link, as a shared location is. */
export function isLocationMessage(text: string): boolean {
  const value = text.trim();
  return /^https:\/\/\S+$/.test(value) && !!mapLinkPlace(value);
}
