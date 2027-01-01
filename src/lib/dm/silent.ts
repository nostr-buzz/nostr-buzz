import { DM_KIND, type Rumor } from '@/lib/dm/types';

/**
 * Send quietly: the message carries `["silent", "1"]` inside the encryption and arrives without a
 * sound. It still shows a notification and counts as unread. See NIP.md.
 */
const SILENT = 'silent';

export const SILENT_TAG = [SILENT, '1'];

export function isSilentMessage({ kind, tags }: Pick<Rumor, 'kind' | 'tags'>): boolean {
  return (kind === DM_KIND.chat || kind === DM_KIND.file) && tags.some(([name, value]) => name === SILENT && value === '1');
}
