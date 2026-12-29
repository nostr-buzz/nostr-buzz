import { useNostr } from '@nostrify/react';
import { Download, History, Loader2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { SettingInline } from '@/components/settings/SettingInline';
import { VersionsDialog } from '@/components/settings/VersionsDialog';
import { Button } from '@/components/ui/button';
import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { GLOBAL_RELAYS } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { uniqueRelays } from '@/lib/dm/relays';
import { exportFileName, saveFile } from '@/lib/export';
import { locale, t, tf } from '@/lib/i18n';
import { accountLines, type CopyProgress, putBack, readAccountFile } from '@/lib/relayTools';

const number = (value: number) => value.toLocaleString(locale());
const MAX_FILE = 200 * 1024 * 1024;

/** Everything the account published, as a file, and back again. And how things were before. */
export function AccountFile() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const { toast } = useToast();
  const [busy, setBusy] = useState<'export' | 'import'>();
  const [progress, setProgress] = useState<CopyProgress>();
  const [versions, setVersions] = useState(false);
  const running = useRef<AbortController>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => running.current?.abort(), []);
  if (!user) return null;
  const { relays } = config.relayMetadata;

  const run = async (what: 'export' | 'import', work: (signal: AbortSignal) => Promise<string | undefined>) => {
    const controller = new AbortController();
    running.current = controller;
    setBusy(what);
    try {
      const title = await work(controller.signal);
      if (title) toast({ title });
    } catch (error) {
      if (!controller.signal.aborted) toast({ title: what === 'export' ? t('Could not export') : t('Could not import'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(undefined);
      setProgress(undefined);
    }
  };
  const save = () => run('export', async (signal) => {
    const { text, count } = await accountLines(nostr, uniqueRelays([...relays.map(({ url }) => url), ...GLOBAL_RELAYS]), user.pubkey, signal, setProgress);
    if (!count) throw new Error(t('Nothing found on your relays.'));
    return await saveFile(exportFileName('account', 'jsonl'), text, 'application/jsonl') ? t('Exported') : undefined;
  });
  const load = (file: File) => run('import', async (signal) => {
    if (file.size > MAX_FILE) throw new Error(t('This file is too big.'));
    const events = readAccountFile(await file.text(), user.pubkey);
    if (!events.length) throw new Error(t('Nothing by you in this file.'));
    const { sent } = await putBack(nostr, events, uniqueRelays(relays.filter(({ write }) => write).map(({ url }) => url)), signal, setProgress);
    if (!sent) throw new Error(t('No relay accepted it.'));
    return tf('{n} put back', { n: number(events.length) });
  });
  const line = (what: 'export' | 'import', still: string) => busy !== what || !progress ? still
    : progress.stage === 'reading' ? tf('Reading {n} of {total}', { n: number(progress.done + 1), total: number(progress.total) }) : tf('Sent {n} of {total}', { n: number(progress.done), total: number(progress.total) });
  const stop = <Button variant="outline" className="shrink-0" onClick={() => running.current?.abort()}><Loader2 className="motion-safe:animate-spin" /> {t('Stop')}</Button>;

  return (
    <>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <SettingInline label={t('Earlier versions')} description={t('Get back an old profile or follow list')} />
        <Button variant="outline" className="shrink-0" onClick={() => setVersions(true)}><History /> {t('Open')}</Button>
      </div>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <div className="min-w-0" aria-live="polite"><SettingInline label={t('Export my account')} description={line('export', t('Posts, profile and lists in one file'))} /></div>
        {busy === 'export' ? stop : <Button variant="outline" className="shrink-0" disabled={!!busy} onClick={() => void save()}><Download /> {t('Export')}</Button>}
      </div>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <div className="min-w-0" aria-live="polite"><SettingInline label={t('Import my account')} description={line('import', t('Puts that file back on your relays'))} /></div>
        {busy === 'import' ? stop : <Button variant="outline" className="shrink-0" disabled={!!busy} onClick={() => picker.current?.click()}><Upload /> {t('Import')}</Button>}
        <input ref={picker} type="file" hidden accept=".jsonl,.json,.txt" onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void load(file);
        }} />
      </div>
      {versions && <VersionsDialog onClose={() => setVersions(false)} />}
    </>
  );
}
