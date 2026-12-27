/** Hours of the day (this device's clock) when alerts arrive without sound. Minutes after midnight. */
export interface QuietHours {
  from: number;
  to: number;
}

/** Whether `at` falls in the quiet hours, which may run past midnight. The same start and end is a whole day. */
export function isQuiet(hours: QuietHours | undefined, at = new Date()): boolean {
  if (!hours) return false;
  const minute = at.getHours() * 60 + at.getMinutes();
  const { from, to } = hours;
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/** The quiet hours as set, or nothing while they are off. */
export function quietHoursOf(settings: { quietHours: boolean; quietFrom: number; quietTo: number }): QuietHours | undefined {
  return settings.quietHours ? { from: settings.quietFrom, to: settings.quietTo } : undefined;
}

export const toClock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export function fromClock(value: string): number | undefined {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  if (!match) return undefined;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes < 24 * 60 ? minutes : undefined;
}
