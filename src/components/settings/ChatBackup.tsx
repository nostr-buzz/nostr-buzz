import { ArchiveRestore, Loader2, ShieldCheck } from 'lucide-react';
import { useRef } from 'react';

import { SettingInline } from '@/components/settings/SettingInline';
import { Button } from '@/components/ui/button';
import { useChatBackup } from '@/hooks/useChatBackup';
import { locale, t, tf } from '@/lib/i18n';

/** Every chat in one encrypted file, and back again on any device with the same account. */
export function ChatBackup() {
  const { busy, savedAt, save, restore } = useChatBackup();
  const picker = useRef<HTMLInputElement>(null);
  const last = savedAt ? tf('Last backup: {date}', { date: new Date(savedAt).toLocaleDateString(locale(), { dateStyle: 'medium' }) }) : undefined;

  return (
    <>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <SettingInline label={t('Chat backup')} description={<>{t('Encrypted. Only your account can open it.')}{last && <span className="block">{last}</span>}</>} />
        <Button variant="outline" className="shrink-0" disabled={!!busy} onClick={() => void save()}>
          {busy === 'save' ? <Loader2 className="motion-safe:animate-spin" /> : <ShieldCheck />} {t('Back up')}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <SettingInline label={t('Restore chats')} description={t('Adds the messages of a backup file')} />
        <Button variant="outline" className="shrink-0" disabled={!!busy} onClick={() => picker.current?.click()}>
          {busy === 'restore' ? <Loader2 className="motion-safe:animate-spin" /> : <ArchiveRestore />} {t('Restore')}
        </Button>
        <input ref={picker} type="file" hidden aria-label={t('Restore chats')} onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void restore(file);
        }} />
      </div>
    </>
  );
}
