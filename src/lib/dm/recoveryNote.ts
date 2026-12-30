import { DM_KIND, type Rumor } from '@/lib/dm/types';

/**
 * Two chat messages of recovery with friends (see lib/recovery.ts): "I chose you" to a friend, and
 * "I helped" to the account, which warns its owner when it wasn't them who asked.
 */
export type RecoveryNote = 'chosen' | 'helped';

const TAG = 'buzz-recovery';

/** What a chat row says. */
export const RECOVERY_PREVIEW: Record<RecoveryNote, string> = {
  chosen: '🔑 Recovery friend',
  helped: '🔑 Recovery alert',
};

/** What other apps show. */
export const RECOVERY_CONTENT: Record<RecoveryNote, string> = {
  chosen: '🔑 I chose you as a recovery friend on nostr.buzz. If I lose my key, I will send you a link. Talk to me before you help.',
  helped: '🔑 I helped recover your account on nostr.buzz. If that was not you, change your recovery friends now.',
};

export const recoveryNoteTags = (note: RecoveryNote): string[][] => [['t', TAG], ['recovery', note]];

export function recoveryNote(message: Pick<Rumor, 'kind' | 'tags'>): RecoveryNote | undefined {
  if (message.kind !== DM_KIND.chat || !message.tags.some(([name, value]) => name === 't' && value === TAG)) return undefined;
  const note = message.tags.find(([name]) => name === 'recovery')?.[1];
  return note === 'chosen' || note === 'helped' ? note : undefined;
}
