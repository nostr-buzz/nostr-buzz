import { KeyRound } from 'lucide-react';
import { useState } from 'react';

import { KeyBackupDialog } from '@/components/auth/KeyBackup';
import { SettingInline } from '@/components/settings/SettingInline';
import { Button } from '@/components/ui/button';
import { useKeyBackup } from '@/hooks/useKeyBackup';
import { t } from '@/lib/i18n';

/** The amber dot of a key that has no copy yet. */
export function KeyBackupDot() {
  const { needed } = useKeyBackup();
  return needed && <span className="size-2 shrink-0 rounded-full bg-amber-500" role="img" aria-label={t('Not backed up yet')} />;
}

/** Keep a copy of the account's key, or see where it is when this app doesn't hold it. */
export function KeyBackupSetting() {
  const backup = useKeyBackup();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <SettingInline label={t('Secret key')} description={
        backup.nsec ? (
          <span className="inline-flex items-center gap-1.5">
            {backup.needed && <span aria-hidden="true" className="size-2 rounded-full bg-amber-500" />}
            {backup.needed ? t('Not backed up yet') : t('Backed up')}
          </span>
        ) : backup.keptBy === 'extension' ? t('Kept in your browser extension. Back it up there.') : t('Kept in your signer app. Back it up there.')
      } />
      {backup.nsec && (
        <Button variant={backup.needed ? 'default' : 'outline'} className="shrink-0" onClick={() => setOpen(true)}>
          <KeyRound /> {t('Back up')}
        </Button>
      )}
      <KeyBackupDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}
