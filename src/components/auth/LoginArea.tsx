import { Suspense, useEffect } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { fetchAuthDialog, useJoinDialogs } from '@/hooks/useJoinDialogs';
import { useLoggedInAccounts } from '@/hooks/useLoggedInAccounts';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';

import { JoinDialogs } from './JoinDialogs';
import { lazy } from '@/lib/lazy';

const AccountSwitcher = lazy(() => import('./AccountSwitcher').then((module) => ({ default: module.AccountSwitcher })));

export interface LoginAreaProps {
  className?: string;
}

export function LoginArea({ className }: LoginAreaProps) {
  const { currentUser } = useLoggedInAccounts();
  const { join, openAuth, dialogs } = useJoinDialogs();

  // Someone who isn't logged in is likely to tap Join: have the dialog ready by then.
  useEffect(() => {
    if (currentUser) return;
    const timer = window.setTimeout(fetchAuthDialog, 2500);
    return () => window.clearTimeout(timer);
  }, [currentUser]);

  return (
    <div className={cn('inline-flex items-center justify-center', className)}>
      {currentUser ? (
        // Same size as the switcher's button, so nothing moves when it arrives.
        <Suspense fallback={<span className="flex h-10 items-center p-1" aria-hidden="true"><span className="size-8 rounded-full bg-muted" /></span>}>
          <AccountSwitcher onAddAccountClick={openAuth} />
        </Suspense>
      ) : (
        <Button
          onPointerDown={fetchAuthDialog}
          onClick={() => void join()}
          className="flex items-center gap-2 px-5 py-2 rounded-full bg-primary text-primary-foreground font-medium transition-all hover:bg-primary/90 animate-scale-in"
        >
          <span className="truncate">{t('Join')}</span>
        </Button>
      )}

      <JoinDialogs state={dialogs} />
    </div>
  );
}
