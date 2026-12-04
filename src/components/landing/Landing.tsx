import { t } from '@/lib/i18n';
import { Download, KeyRound } from 'lucide-react';
import { useState } from 'react';

import { LoginArea } from '@/components/auth/LoginArea';
import { Bee3D } from '@/components/brand/Bee3D';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { InstallHelpDialog } from '@/components/InstallHelpDialog';
import { Button } from '@/components/ui/button';
import { promptInstall, useCanInstall } from '@/lib/install';
import { isStandalone } from '@/lib/push/client';

/** The page people see before they join: one screen, one message, one button. */
export function Landing() {
  const canInstall = useCanInstall();
  const [installed] = useState(isStandalone);
  const [installHelp, setInstallHelp] = useState(false);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="safe-sides border-b bg-card pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 max-w-xl items-center px-2 sm:px-4">
          <AppSwitcher current="messenger" />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-6 pt-[max(2.5rem,env(safe-area-inset-top))] pb-10 text-center">
        <Bee3D interactive label={t('The nostr.buzz bee')} className="size-56 sm:size-64" />

        <h1 className="mt-4 font-display text-5xl leading-[1.05] font-extrabold tracking-tight text-balance sm:text-6xl">
          {t('Your community on {nostr}').split('{nostr}')[0]}<span className="text-amber-600 dark:text-amber-400">Nostr</span>{t('Your community on {nostr}').split('{nostr}')[1]}
        </h1>
        <p className="mt-5 text-lg text-pretty text-muted-foreground sm:text-xl">
          {t('Share posts and articles, chat privately, and make voice or video calls. Send bitcoin to friends and zap creators from your built-in wallet.')}
        </p>

        <LoginArea className="mt-9 [&_button]:h-13 [&_button]:px-10 [&_button]:text-lg" />

        {!installed && (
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
      </main>

      <InstallHelpDialog open={installHelp} onOpenChange={setInstallHelp} />

      <footer className="pb-[max(1.25rem,env(safe-area-inset-bottom))] text-center text-sm text-muted-foreground">
        {t('Free and open source')}
      </footer>
    </div>
  );
}
