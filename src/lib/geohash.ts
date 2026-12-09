const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export interface LatLon {
  lat: number;
  lon: number;
}

/** A geohash's center, or undefined when it isn't one. */
export function decodeGeohash(hash: string): LatLon | undefined {
  const clean = hash.trim().toLowerCase();
  if (!clean || clean.length > 12) return undefined;
  const lat = [-90, 90];
  const lon = [-180, 180];
  let even = true;
  for (const char of clean) {
    const value = BASE32.indexOf(char);
    if (value < 0) return undefined;
    for (let bit = 4; bit >= 0; bit--) {
      const range = even ? lon : lat;
      const mid = (range[0] + range[1]) / 2;
      if ((value >> bit) & 1) range[0] = mid;
      else range[1] = mid;
      even = !even;
    }
  }
  return { lat: (lat[0] + lat[1]) / 2, lon: (lon[0] + lon[1]) / 2 };
}

/** The geohash of a point, `precision` characters long (9 is about 5 m). */
export function encodeGeohash({ lat, lon }: LatLon, precision = 9): string {
  const latRange = [-90, 90];
  const lonRange = [-180, 180];
  let hash = '';
  let even = true;
  let value = 0;
  let bits = 0;
  while (hash.length < precision) {
    const range = even ? lonRange : latRange;
    const point = even ? lon : lat;
    const mid = (range[0] + range[1]) / 2;
    value <<= 1;
    if (point >= mid) {
      value |= 1;
      range[0] = mid;
    } else {
      range[1] = mid;
    }
    even = !even;
    if (++bits === 5) {
      hash += BASE32[value];
      value = 0;
      bits = 0;
    }
  }
  return hash;
}

/** A map of the point on OpenStreetMap. */
export function osmLink({ lat, lon }: LatLon, zoom = 16): string {
  const y = lat.toFixed(5);
  const x = lon.toFixed(5);
  return `https://www.openstreetmap.org/?mlat=${y}&mlon=${x}#map=${zoom}/${y}/${x}`;
}
