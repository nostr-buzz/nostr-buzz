import { locale } from '@/lib/i18n';

/** "in 2 days", "in 5 hours" in the app's language. Both times in seconds. */
export function timeLeft(endsAt: number, now: number): string {
  const seconds = endsAt - now;
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  if (seconds >= 86_400) return format.format(Math.round(seconds / 86_400), 'day');
  if (seconds >= 3600) return format.format(Math.round(seconds / 3600), 'hour');
  return format.format(Math.max(1, Math.round(seconds / 60)), 'minute');
}
