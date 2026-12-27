import { t } from '@/lib/i18n';
import { Download, KeyRound } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';

import chatDark from '@/assets/landing/chat-dark.webp';
import chatLight from '@/assets/landing/chat-light.webp';
import chatsDark from '@/assets/landing/chats-dark.webp';
import chatsLight from '@/assets/landing/chats-light.webp';
import hiveDark from '@/assets/landing/hive-dark.webp';
import hiveLight from '@/assets/landing/hive-light.webp';
import { AppDownloads } from '@/components/AppDownloads';
import { LoginArea } from '@/components/auth/LoginArea';
import { Bee3D } from '@/components/brand/Bee3D';
import { Button } from '@/components/ui/button';
import { desktopPlatform, isDesktopApp } from '@/lib/desktop';
import { promptInstall, useCanInstall } from '@/lib/install';
import { isStandalone } from '@/lib/push/client';

// Only opened on a tap, so it stays out of the landing page's first download.
const InstallHelpDialog = lazy(() => import('@/components/InstallHelpDialog').then((module) => ({ default: module.InstallHelpDialog })));

/** The app itself, with made-up people: e2e/landing-pictures.spec.ts takes these. */
const PICTURES = [
  { title: 'Chat and call in private', light: chatLight, dark: chatDark },
  { title: 'Share with everyone', light: hiveLight, dark: hiveDark },
  { title: 'Everyone in one place', light: chatsLight, dark: chatsDark },
];

/** The page people see before they join: one message, one button, where to get the apps, and what they look like. */
export function Landing() {
  const canInstall = useCanInstall();
  const [installed] = useState(() => isStandalone() || isDesktopApp());
  // A computer gets the desktop app below instead of the installed web app.
  const [computer] = useState(() => desktopPlatform() !== undefined);
  const [installHelp, setInstallHelp] = useState(false);
  /** Kept mounted once opened, so it can animate closed. */
  const [helpUsed, setHelpUsed] = useState(false);
  if (installHelp && !helpUsed) setHelpUsed(true);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-6 pt-[max(2.5rem,env(safe-area-inset-top))] pb-10 text-center">
        <Bee3D interactive label={t('The nostr.buzz bee')} className="size-56 sm:size-64" />

        <h1 className="mt-4 font-display text-5xl leading-[1.05] font-extrabold tracking-tight text-balance sm:text-6xl">
          {t('Your community on {nostr}').split('{nostr}')[0]}<span className="text-amber-600 dark:text-amber-400">Nostr</span>{t('Your community on {nostr}').split('{nostr}')[1]}
        </h1>
        <p className="mt-5 text-lg text-pretty text-muted-foreground sm:text-xl">
          {t('Share posts and articles, chat privately, and make voice or video calls. Send bitcoin to friends and zap creators from your built-in wallet.')}
        </p>

        <LoginArea className="mt-9 [&_button]:h-13 [&_button]:px-10 [&_button]:text-lg" />

        {!installed && !computer && (
          <Button
            variant="ghost"
            className="mt-3 h-11 rounded-full px-5 text-base text-muted-foreground"
            onClick={() => (canInstall ? void promptInstall() : setInstallHelp(true))}
          >
            <Download /> {t('Install the app')}
          </Button>
        )}

        <p className="mt-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          <KeyRound className="size-3.5" aria-hidden="true" /> {t('Join without a phone number or email')}
        </p>

        <section aria-labelledby="landing-apps" className="mt-10 w-full">
          <h2 id="landing-apps" className="text-sm font-medium text-muted-foreground">
            {t('Get nostr.buzz')}
          </h2>
          <AppDownloads className="mt-3" />
        </section>
        <section aria-labelledby="landing-pictures" className="mt-16 w-full sm:mt-20 md:w-[min(60rem,calc(100vw-3rem))]">
          <h2 id="landing-pictures" className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
            {t('Inside nostr.buzz')}
          </h2>
          <ul className="mt-8 grid justify-center gap-12 md:grid-cols-3 md:gap-8">
            {PICTURES.map(({ title, light, dark }) => (
              <li key={title}>
                <h3 className="text-lg font-semibold">{t(title)}</h3>
                {/* Only the one for the theme in use is fetched, and only when it is near. */}
                {[light, dark].map((picture) => (
                  <img
                    key={picture}
                    src={picture}
                    alt=""
                    width={640}
                    height={1280}
                    loading="lazy"
                    decoding="async"
                    className={`mx-auto mt-4 h-auto w-full max-w-72 rounded-3xl border shadow-lg ${picture === light ? 'dark:hidden' : 'hidden dark:block'}`}
                  />
                ))}
              </li>
            ))}
          </ul>
        </section>
      </main>

      {helpUsed && (
        <Suspense>
          <InstallHelpDialog open={installHelp} onOpenChange={setInstallHelp} />
        </Suspense>
      )}

      <footer className="pb-[max(1.25rem,env(safe-area-inset-bottom))] text-center text-sm text-muted-foreground">
        {t('Free and open source')}
      </footer>
    </div>
  );
}
