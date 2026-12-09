import { lazy, Suspense, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { useLoggedInAccounts } from '@/hooks/useLoggedInAccounts';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';

// The sign-in dialogs load when needed, so the landing page's first download stays small.
const loadAuthDialog = () => import('./AuthDialog');
const AuthDialog = lazy(loadAuthDialog);
const QuickLoginDialog = lazy(() => import('./QuickLoginDialog').then((module) => ({ default: module.QuickLoginDialog })));
const fetchAuthDialog = () => void loadAuthDialog().catch(() => undefined);
const AccountSwitcher = lazy(() => import('./AccountSwitcher').then((module) => ({ default: module.AccountSwitcher })));

/** Minimal shape of the NIP-07 provider injected at `window.nostr`. */
interface Nip07Provider {
  getPublicKey(): Promise<string>;
}

function getNip07Provider(): Nip07Provider | undefined {
  if (typeof window === 'undefined' || !('nostr' in window)) return undefined;
  const provider = (window as { nostr?: unknown }).nostr;
  if (
    provider &&
    typeof (provider as Nip07Provider).getPublicKey === 'function'
  ) {
    return provider as Nip07Provider;
  }
  return undefined;
}

export interface LoginAreaProps {
  className?: string;
}

export function LoginArea({ className }: LoginAreaProps) {
  const { currentUser } = useLoggedInAccounts();
  const [authDialogOpen, setAuthDialogOpen] = useState(false);
  const [quickLoginPubkey, setQuickLoginPubkey] = useState<string | null>(null);
  /** Kept mounted once opened, so it can animate closed. */
  const [authUsed, setAuthUsed] = useState(false);
  if (authDialogOpen && !authUsed) setAuthUsed(true);

  // Someone who isn't logged in is likely to tap Join: have the dialog ready by then.
  useEffect(() => {
    if (currentUser) return;
    const timer = window.setTimeout(fetchAuthDialog, 2500);
    return () => window.clearTimeout(timer);
  }, [currentUser]);

  const handleJoin = async () => {
    const provider = getNip07Provider();
    if (provider) {
      try {
        const pubkey = await provider.getPublicKey();
        if (pubkey) {
          setQuickLoginPubkey(pubkey);
          return;
        }
      } catch {
        // Extension declined or errored — fall through to the full dialog.
      }
    }
    setAuthDialogOpen(true);
  };

  return (
    <div className={cn('inline-flex items-center justify-center', className)}>
      {currentUser ? (
        // Same size as the switcher's button, so nothing moves when it arrives.
        <Suspense fallback={<span className="flex h-10 items-center p-1" aria-hidden="true"><span className="size-8 rounded-full bg-muted" /></span>}>
          <AccountSwitcher onAddAccountClick={() => setAuthDialogOpen(true)} />
        </Suspense>
      ) : (
        <Button
          onPointerDown={fetchAuthDialog}
          onClick={handleJoin}
          className="flex items-center gap-2 px-5 py-2 rounded-full bg-primary text-primary-foreground font-medium transition-all hover:bg-primary/90 animate-scale-in"
        >
          <span className="truncate">{t('Join')}</span>
        </Button>
      )}

      {quickLoginPubkey && (
        <Suspense>
          <QuickLoginDialog
            isOpen={quickLoginPubkey !== null}
            pubkey={quickLoginPubkey}
            onClose={() => setQuickLoginPubkey(null)}
            onOtherLogin={() => {
              setQuickLoginPubkey(null);
              setAuthDialogOpen(true);
            }}
          />
        </Suspense>
      )}

      {authUsed && (
        <Suspense>
          <AuthDialog isOpen={authDialogOpen} onClose={() => setAuthDialogOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
