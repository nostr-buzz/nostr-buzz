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

/** OpenStreetMap's standard map, as 256 px tiles. Its terms ask for the credit below. */
export const TILE_TEMPLATE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const MAP_CREDIT_URL = 'https://www.openstreetmap.org/copyright';
const TILE = 256;
/** Web Mercator stops here. */
const MAX_LATITUDE = 85.05112878;

export interface Tile {
  key: string;
  src: string;
  /** Position of the tile's top left corner in the box, in px. */
  left: number;
  top: number;
}

/** The tiles that fill a width × height box centered on a place, at a zoom level. */
export function tilesAround({ lat, lon }: LatLon, zoom: number, width: number, height: number): Tile[] {
  const count = 2 ** zoom;
  const radians = (Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat)) * Math.PI) / 180;
  const x = ((lon + 180) / 360) * count * TILE;
  const y = ((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2) * count * TILE;
  const left = x - width / 2;
  const top = y - height / 2;
  const tiles: Tile[] = [];
  for (let row = Math.floor(top / TILE); row <= Math.floor((top + height - 1) / TILE); row++) {
    if (row < 0 || row >= count) continue;
    for (let column = Math.floor(left / TILE); column <= Math.floor((left + width - 1) / TILE); column++) {
      const wrapped = ((column % count) + count) % count;
      tiles.push({
        key: `${column}/${row}`,
        src: TILE_TEMPLATE.replace('{z}', String(zoom)).replace('{x}', String(wrapped)).replace('{y}', String(row)),
        left: Math.round(column * TILE - left),
        top: Math.round(row * TILE - top),
      });
    }
  }
  return tiles;
}

/** Meters between two places (haversine). */
export function distanceMeters(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** South west and north east corners. */
export type Bounds = [LatLon, LatLon];

export interface FoundPlace {
  id: string;
  name: string;
  /** The rest of the address. */
  detail: string;
  place: LatLon;
  bounds?: Bounds;
}

const coordinate = (value: unknown, limit: number): number => {
  const number = typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(number) && Math.abs(number) <= limit ? number : Number.NaN;
};

/** Nominatim search results, keeping only well formed places. */
export function parseFoundPlaces(data: unknown): FoundPlace[] {
  if (!Array.isArray(data)) return [];
  const places: FoundPlace[] = [];
  // One place can be several map objects (a tower as a point and as a building): list it once.
  const seen = new Set<string>();
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const lat = coordinate(record.lat, 90);
    const lon = coordinate(record.lon, 180);
    const full = typeof record.display_name === 'string' ? record.display_name.trim() : '';
    if (Number.isNaN(lat) || Number.isNaN(lon) || !full) continue;
    const name = (typeof record.name === 'string' && record.name.trim()) || full.split(',')[0].trim();
    const detail = full.startsWith(name) ? full.slice(name.length).replace(/^[\s,،]+/, '') : full;
    if (seen.has(full)) continue;
    seen.add(full);
    let bounds: Bounds | undefined;
    if (Array.isArray(record.boundingbox) && record.boundingbox.length === 4) {
      const [south, north, west, east] = [coordinate(record.boundingbox[0], 90), coordinate(record.boundingbox[1], 90), coordinate(record.boundingbox[2], 180), coordinate(record.boundingbox[3], 180)];
      if (![south, north, west, east].some(Number.isNaN) && south <= north && west <= east) bounds = [{ lat: south, lon: west }, { lat: north, lon: east }];
    }
    places.push({ id: String(record.place_id ?? `${lat},${lon}`), name, detail, place: { lat, lon }, bounds });
  }
  return places;
}

/**
 * Places matching a search, from OpenStreetMap's Nominatim. Its policy allows a search when asked
 * (not while typing) and at most one a second; results near `near` come first.
 */
export async function searchPlaces(query: string, options: { language?: string; near?: Bounds; signal?: AbortSignal } = {}): Promise<FoundPlace[]> {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', '6');
  url.searchParams.set('q', query);
  if (options.language) url.searchParams.set('accept-language', options.language);
  if (options.near) {
    const [southWest, northEast] = options.near;
    url.searchParams.set('viewbox', [southWest.lon, northEast.lat, northEast.lon, southWest.lat].map((value) => value.toFixed(5)).join(','));
  }
  const response = await fetch(url, { signal: options.signal, credentials: 'omit' });
  if (!response.ok) throw new Error(`Search failed: ${response.status}`);
  return parseFoundPlaces(await response.json());
}
