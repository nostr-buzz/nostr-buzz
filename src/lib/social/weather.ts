import type { NostrEvent } from '@nostrify/nostrify';

import { locale, t } from '@/lib/i18n';

/** A weather station, with a key of its own, and what its sensors read. */
export const WEATHER_STATION = 16158;
export const WEATHER_READING = 4223;

export const stationAddress = (pubkey: string): string => `${WEATHER_STATION}:${pubkey}:`;

const SENSORS: Record<string, { label: () => string; unit: string; digits?: number }> = {
  temp: { label: () => t('Temperature'), unit: '°C', digits: 1 },
  humidity: { label: () => t('Humidity'), unit: '%', digits: 0 },
  pressure: { label: () => t('Air pressure'), unit: 'hPa', digits: 0 },
  pm1: { label: () => 'PM1', unit: 'µg/m³' },
  pm25: { label: () => 'PM2.5', unit: 'µg/m³' },
  pm10: { label: () => 'PM10', unit: 'µg/m³' },
  co2: { label: () => 'CO₂', unit: 'ppm', digits: 0 },
  voc_index: { label: () => 'VOC', unit: '', digits: 0 },
  nox_index: { label: () => 'NOx', unit: '', digits: 0 },
  light: { label: () => t('Light'), unit: 'lx', digits: 0 },
  wind_speed: { label: () => t('Wind'), unit: 'm/s' },
  rain: { label: () => t('Rain'), unit: 'mm' },
};
const ORDER = Object.keys(SENSORS);

export const sensorLabel = (type: string): string => SENSORS[type]?.label() ?? type;

export interface Measure { type: string; value: number; at: number }

/** The numbers one reading holds. Pressure in pascal is told in hectopascal. */
export function measuresOf(event: NostrEvent): Measure[] {
  if (event.kind !== WEATHER_READING) return [];
  return event.tags.flatMap(([type, raw]) => {
    if (!SENSORS[type] || !raw?.trim()) return [];
    const value = Number(raw);
    return Number.isFinite(value) ? [{ type, value: type === 'pressure' && value > 20_000 ? value / 100 : value, at: event.created_at }] : [];
  });
}

export function showMeasure({ type, value }: Pick<Measure, 'type' | 'value'>): string {
  const { unit, digits = 1 } = SENSORS[type];
  return `${new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(value)}${unit && (unit === '%' || unit.startsWith('°') ? unit : ` ${unit}`)}`;
}

/** The newest of each sensor, and how temperature went, oldest first. */
export function summarize(readings: readonly NostrEvent[]): { now: Measure[]; history: Map<string, Measure[]> } {
  const history = new Map<string, Measure[]>();
  for (const measure of readings.flatMap(measuresOf).sort((a, b) => a.at - b.at)) history.set(measure.type, [...history.get(measure.type) ?? [], measure]);
  const now = [...history.values()].map((list) => list.at(-1)!).sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
  return { now, history };
}
