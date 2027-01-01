import { Download, KeyRound } from 'lucide-react';
import { Suspense, useState } from 'react';

import { AppDownloads } from '@/components/AppDownloads';
import { LoginArea } from '@/components/auth/LoginArea';
import { Bee3D } from '@/components/brand/Bee3D';
import { Button } from '@/components/ui/button';
import { desktopPlatform, isDesktopApp } from '@/lib/desktop';
import { t } from '@/lib/i18n';
import { promptInstall, useCanInstall } from '@/lib/install';
import { isStandalone } from '@/lib/push/client';
import { lazy } from '@/lib/lazy';

// Only opened on a tap, so it stays out of the landing page's first download.
const InstallHelpDialog = lazy(() => import('@/components/InstallHelpDialog').then((module) => ({ default: module.InstallHelpDialog })));

/**
 * The page people see before they join: one message, one button and where to get the apps. It all fits
 * one screen: the bee, the words and the gaps shrink with the height, and a phone on its side puts the
 * bee next to the words. Only very large text can still make it scroll.
 */
export function Landing() {
  const canInstall = useCanInstall();
  const [installed] = useState(() => isStandalone() || isDesktopApp());
  // A computer gets the desktop app below instead of the installed web app.
  const [computer] = useState(() => desktopPlatform() !== undefined);
  const [installHelp, setInstallHelp] = useState(false);
  /** Kept mounted once opened, so it can animate closed. */
  const [helpUsed, setHelpUsed] = useState(false);
  if (installHelp && !helpUsed) setHelpUsed(true);
  const [before, after] = t('Your community on {nostr}').split('{nostr}');

  return (
    <div className="flex min-h-[var(--page-height,100dvh)] flex-col bg-background px-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center text-center low:max-w-3xl low:flex-row low:gap-10">
        <Bee3D interactive label={t('The nostr.buzz bee')} className="size-[clamp(7rem,30dvh,16rem)] shrink-0 max-[22rem]:size-24 low:size-[min(60dvh,14rem)]" />

        <div className="flex flex-col items-center">
          <h1 className="mt-[clamp(0.5rem,2dvh,1.5rem)] font-display text-[clamp(2rem,min(10vw,7.5dvh),3.75rem)] leading-[1.08] font-extrabold tracking-tight text-balance low:mt-0 low:text-3xl">
            {before}<span className="text-amber-600 dark:text-amber-400">Nostr</span>{after}
          </h1>
          <p className="mt-[clamp(0.5rem,2dvh,1.25rem)] max-w-md text-lg text-balance text-muted-foreground max-[22rem]:text-base low:text-base">
            {t('Posts, private chats, calls and a bitcoin wallet in one app.')}
          </p>

          <LoginArea className="mt-[clamp(1rem,4dvh,2.25rem)] low:mt-4 [&_button]:h-13 [&_button]:px-12 [&_button]:text-lg low:[&_button]:h-11" />

          <p className="mt-[clamp(0.75rem,2dvh,1.25rem)] inline-flex items-center gap-1.5 text-sm text-muted-foreground">
            <KeyRound className="size-3.5 shrink-0" aria-hidden="true" /> {t('Join without a phone number or email')}
          </p>
        </div>
      </main>

      <section aria-label={t('Get nostr.buzz')} className="flex flex-col items-center gap-1 pt-4 low:flex-row low:justify-center low:gap-4 low:pt-2">
        {!installed && !computer && (
          <Button
            variant="ghost"
            className="h-11 rounded-full px-5 text-base text-muted-foreground"
            onClick={() => (canInstall ? void promptInstall() : setInstallHelp(true))}
          >
            <Download /> {t('Install the app')}
          </Button>
        )}
        <AppDownloads className="low:[&_a]:size-9 low:[&_a]:px-0 low:[&_span]:hidden" />
      </section>

      {helpUsed && (
        <Suspense>
          <InstallHelpDialog open={installHelp} onOpenChange={setInstallHelp} />
        </Suspense>
      )}
    </div>
  );
}
