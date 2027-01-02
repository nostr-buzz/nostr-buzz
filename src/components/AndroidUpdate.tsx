import { Download } from 'lucide-react';
import { useState } from 'react';

import { SetupPrompt } from '@/components/chat/SetupPrompt';
import { SettingInline } from '@/components/settings/SettingInline';
import { Button } from '@/components/ui/button';
import { UpdateDialog } from '@/components/UpdateDialog';
import { useAndroidUpdate } from '@/hooks/useAndroidUpdate';
import { useCalls } from '@/hooks/useCalls';
import { installAndroidUpdate } from '@/lib/androidUpdater';
import { type AndroidApp, putOff, putOffForToday, putOffToday, putOffVersion, updateTries } from '@/lib/androidUpdate';
import { ANDROID_DOWNLOAD } from '@/lib/desktop';
import { t, tf } from '@/lib/i18n';

/** After this many tries without a new version, the file is offered instead. */
const TRIES = 2;

/** Opens in the phone's browser, which downloads the file. Tapping it there installs it over this one. */
function download(app: AndroidApp | undefined) {
  if (app?.inChrome) window.open(ANDROID_DOWNLOAD, '_blank', 'noopener');
  // The app's own window never leaves the site: it hands the address to the browser (Page.java).
  else window.location.assign(ANDROID_DOWNLOAD);
}

/** At the top of the chat list and Home, in an Android app older than the newest one. */
export function AndroidUpdateBanner() {
  const { app, newer, updater } = useAndroidUpdate();
  const [later, setLater] = useState(putOffVersion);
  if (!newer || later === newer || updater) return null;
  return (
    <SetupPrompt
      icon={<Download className="size-5" />}
      title={t('New app version')}
      text={app?.inChrome ? t('Back up your key first: you log in again once.') : t('Download it, then open the file.')}
      action={{ label: t('Download'), onClick: () => download(app) }}
      dismiss={{ label: t('Later'), onClick: () => { putOff(newer); setLater(newer); } }}
    />
  );
}

/** In an app that can update itself: offers the new version, and once put off, again the next day. Never over a call. */
export function AndroidUpdate() {
  const { app, newer, updater } = useAndroidUpdate();
  const { phase } = useCalls();
  const [later, setLater] = useState(putOffToday);
  if (!newer || !updater) return null;
  const busy = updater.stage === 'downloading' || updater.stage === 'installing';
  // Started from Settings after "Later": its end shows here too.
  if (busy && later) setLater(false);
  const byHand = !busy && updateTries() >= TRIES;
  return (
    <UpdateDialog
      open={!later && !updater.asked && phase === 'idle'}
      text={byHand ? t('Download it, then open the file.') : tf('Update to {version}. It takes a moment.', { version: newer })}
      action={byHand ? t('Download') : undefined}
      stage={byHand ? 'none' : updater.stage}
      percent={updater.percent}
      onLater={() => { putOffForToday(); setLater(true); }}
      onUpdate={() => { if (byHand) { download(app); setLater(true); } else installAndroidUpdate(); }}
    />
  );
}

/** In Settings, About: the installed app, and the newer one. */
export function AndroidAppRow() {
  const { app, newer, updater } = useAndroidUpdate();
  if (!app || (!newer && !app.version)) return null;
  const own = updater && updateTries() < TRIES;
  return (
    <div className="flex items-center justify-between gap-4 border-t px-4 py-3.5">
      <SettingInline label={t('Android app')} description={newer ? tf('Version {version} is out', { version: newer }) : app.version} />
      {newer && <Button size="sm" className="shrink-0 rounded-full" onClick={() => own ? installAndroidUpdate() : download(app)}><Download /> {own ? t('Update') : t('Download')}</Button>}
    </div>
  );
}
