import { useState } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useToast } from '@/hooks/useToast';
import { exportFileName, saveFile } from '@/lib/export';
import { locale, t, tf } from '@/lib/i18n';

/** Saves every chat in an encrypted file, and puts such a file back. */
export function useChatBackup() {
  const { user } = useCurrentUser();
  const { backUpChats, restoreChats } = useDM();
  const { toast } = useToast();
  const [busy, setBusy] = useState<'save' | 'restore'>();
  /** When the last backup was saved on this device (milliseconds; 0 for never). */
  const [savedAt, setSavedAt] = useLocalStorage(`nostr-buzz:chat-backup:${user?.pubkey ?? ''}`, 0);

  const run = async (what: 'save' | 'restore', work: () => Promise<string | undefined>) => {
    setBusy(what);
    try {
      const title = await work();
      if (title) toast({ title });
    } catch (error) {
      toast({ title: what === 'save' ? t('Could not back up') : t('Could not restore'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(undefined);
    }
  };

  return {
    busy,
    savedAt,
    save: () => run('save', async () => {
      const file = await backUpChats();
      if (!await saveFile(exportFileName('chats', 'buzzbackup'), file, file.type)) return undefined;
      setSavedAt(Date.now());
      return t('Chats backed up');
    }),
    restore: (file: File) => run('restore', async () => {
      const added = await restoreChats(file);
      return added ? tf('{n} messages restored', { n: added.toLocaleString(locale()) }) : t('Everything was already here');
    }),
  };
}
