import { useNostrLogin } from '@nostrify/react/login';
import { useSyncExternalStore } from 'react';

import { inAndroidApp } from '@/lib/androidApp';
import { keyBackupSnapshot, markKeySaved, snoozeKeyBackup, subscribeKeyBackup } from '@/lib/keyBackup';

/**
 * The current account's secret key, when this app holds it (an nsec login), and whether the
 * person has kept a copy. Extension and remote-signer logins keep the key elsewhere: nothing to back up.
 */
export function useKeyBackup() {
  const { logins } = useNostrLogin();
  const login = logins[0];
  const nsec = login?.type === 'nsec' ? login.data.nsec : undefined;
  const pubkey = nsec ? login?.pubkey : undefined;
  const snapshot = useSyncExternalStore(subscribeKeyBackup, () => keyBackupSnapshot(pubkey));
  const [saved, snoozed] = snapshot.split('|');
  const savedAt = Number(saved) || undefined;
  const needed = !!nsec && !savedAt;
  return {
    nsec,
    /** What holds the key when this app doesn't. */
    keptBy: login?.type === 'extension' && !inAndroidApp() ? 'extension' as const : 'signer' as const,
    savedAt,
    /** The key is only in this app, with no copy anywhere the person said they keep. */
    needed,
    /** Worth a reminder now: needed, and not put off with "Later". */
    remind: needed && snoozed !== '1',
    markSaved: () => { if (pubkey) markKeySaved(pubkey); },
    snooze: () => { if (pubkey) snoozeKeyBackup(pubkey); },
  };
}
