import type { CallResult } from '@/lib/calls/results';
import { t } from '@/lib/i18n';

/** 0:07, 12:30, 1:02:03 */
function callLength(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const pad = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(total % 60)}`;
}

/** The words of a call's row. `missed` ones stand out. */
export function describeCall(call: { outgoing: boolean; video: boolean }, result?: CallResult): { title: string; detail?: string; missed: boolean } {
  const { outgoing, video } = call;
  if (!outgoing && result?.end === 'missed') return { title: video ? t('Missed video call') : t('Missed voice call'), missed: true };
  if (!outgoing && result?.end === 'silenced') return { title: t('Silenced unknown caller'), missed: true };
  const title = outgoing
    ? (video ? t('Outgoing video call') : t('Outgoing voice call'))
    : (video ? t('Incoming video call') : t('Incoming voice call'));
  const detail = result?.end === 'answered' ? (result.seconds === undefined ? undefined : callLength(result.seconds))
    : result?.end === 'declined' ? t('Declined')
    : result?.end === 'busy' ? t('Busy')
    : result?.end === 'unanswered' ? t('No answer') : undefined;
  return { title, detail, missed: false };
}
