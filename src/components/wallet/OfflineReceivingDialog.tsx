import type { NUser } from '@nostrify/react/login';
import { useId, useLayoutEffect, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useWallet } from '@/hooks/useWallet';
import { t } from '@/lib/i18n';
import {
  createReceivingSession, disableHostedReceiving, enableHostedReceiving, getHostedReceiving,
  HostRequestError, type HostedReceivingStatus, type HostedSession,
} from '@/lib/wallet/hostedConnections';
import { readStoredWallet } from '@/lib/wallet/storage';
import type { WalletBackend } from '@/lib/wallet/types';

function subscribeToStorage(notify: () => void) {
  window.addEventListener('storage', notify);
  return () => window.removeEventListener('storage', notify);
}

export function OfflineReceivingDialog({ backend, newlyCreated, onClose }: {
  backend: WalletBackend; newlyCreated: boolean; onClose: () => void;
}) {
  const { user } = useCurrentUser();
  const { sparkInstance } = useWallet();
  const storedInstance = useSyncExternalStore(subscribeToStorage, () => user && readStoredWallet(user.pubkey)?.instance);
  const [attempt, setAttempt] = useState(0);

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Offline receiving')}</DialogTitle>
          <DialogDescription>{newlyCreated
            ? t('Your wallet is saved. Choose whether nostr.buzz can claim incoming Spark payments while your device is offline.')
            : t('Let nostr.buzz claim incoming Spark payments for this wallet while your device is offline.')}</DialogDescription>
        </DialogHeader>
        {user && sparkInstance && storedInstance === sparkInstance ? (
          <ReceivingSettings key={attempt} user={user} backend={backend} instance={sparkInstance} onRefresh={() => setAttempt(n => n + 1)} onClose={onClose} />
        ) : (
          <>
            <DialogBody><p role="status">{t('The wallet on this device changed. Reload to manage the current wallet.')}</p></DialogBody>
            <DialogFooter><Button onClick={() => window.location.reload()}>{t('Reload wallet')}</Button></DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

type View =
  | { phase: 'loading' | 'saving' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; session: HostedSession; status: HostedReceivingStatus };

function ReceivingSettings({ user, backend, instance, onRefresh, onClose }: {
  user: NUser; backend: WalletBackend; instance: string; onRefresh: () => void; onClose: () => void;
}) {
  const { recoveryPhrase } = useWallet();
  const [view, setView] = useState<View>({ phase: 'loading' });
  const [consent, setConsent] = useState(false);
  const field = useId();

  useLayoutEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        if (readStoredWallet(user.pubkey)?.instance !== instance) throw new Error();
        const session = await createReceivingSession(user, backend, controller.signal);
        const status = await getHostedReceiving(session);
        session.checkCurrent();
        setConsent(false);
        setView({ phase: 'ready', session, status });
      } catch {
        if (!controller.signal.aborted) setView({ phase: 'error', message: t('Could not check offline receiving. Check your connection and approve the status request in your signer.') });
      }
    }
    // Wait through Strict Mode's trial mount before requesting a signature.
    const timer = window.setTimeout(() => void load(), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [user, backend, instance]);

  async function change() {
    if (view.phase !== 'ready' || (!view.status.enabled && !consent)) return;
    const { session, status } = view;
    setConsent(false);
    setView({ phase: 'saving' });
    try {
      session.checkCurrent();
      const updated = status.enabled
        ? await disableHostedReceiving(session)
        : await enableHostedReceiving(session, consent, recoveryPhrase);
      session.checkCurrent();
      setView({ phase: 'ready', session, status: updated });
    } catch (error) {
      if (session.signal.aborted) return;
      // A lost answer does not say whether the change was made: ask the host before reporting.
      const now = await getHostedReceiving(session).catch(() => undefined);
      if (session.signal.aborted) return;
      if (now && now.enabled !== status.enabled) {
        setView({ phase: 'ready', session, status: now });
        return;
      }
      const reason = error instanceof HostRequestError ? error.message
        : error instanceof TypeError ? t('Could not reach the wallet host. Check your connection.')
        : error instanceof Error && error.message ? error.message : '';
      setView({ phase: 'error', message: [t('Offline receiving was not changed.'), reason].filter(Boolean).join(' ') });
    }
  }

  const ready = view.phase === 'ready' && view.session.signer === user.signer ? view : undefined;
  const status = ready?.status;
  return (
    <>
      <DialogBody className="space-y-4">
        {status ? (
          <>
            <div role="status" className="space-y-1 rounded-xl border p-3 text-sm">
              <p className="font-semibold">{status.enabled ? t('Enabled for this wallet') : status.viaApps ? t('Provided by connected apps') : t('Offline receiving is off')}</p>
              {(status.enabled || status.viaApps) && <p>{status.online ? t('The receiving host is online.') : t('The receiving host is currently offline.')}</p>}
              {status.viaApps && <p>{t('Hosted apps keep offline receiving active independently. Revoke their access in Connected apps to stop receiving through them.')}</p>}
            </div>
            <p id={field + '-custody'} className="text-sm">
              {t('With offline receiving enabled, nostr.buzz holds an account key that can spend this wallet’s full balance. Your recovery phrase stays on this device. Turning off the service cannot invalidate a copy of that key.')}
            </p>
            {!status.enabled && (
              <div className="flex items-start gap-3 rounded-xl border p-3">
                <Switch id={field} checked={consent} onCheckedChange={setConsent} aria-describedby={field + '-custody'} />
                <Label htmlFor={field} className="leading-snug">{t('I authorize nostr.buzz to hold a key that can spend this wallet’s full balance.')}</Label>
              </div>
            )}
            <Button variant="outline" size="sm" onClick={onRefresh}>{t('Refresh status')}</Button>
          </>
        ) : view.phase === 'error' ? (
          <p role="alert" className="text-sm">{view.message}</p>
        ) : (
          <div role="status" className="space-y-2 text-sm">
            <p>{view.phase === 'saving' ? t('Updating offline receiving…') : t('Checking offline receiving…')}</p>
            <Skeleton aria-hidden="true" className="h-4 w-2/3 motion-reduce:animate-none" />
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t('Close')}</Button>
        {view.phase === 'error' && <Button onClick={onRefresh}>{t('Check status again')}</Button>}
        {status && <Button className="h-auto min-h-10 whitespace-normal" disabled={!status.enabled && !consent} onClick={() => void change()}>
          {status.enabled ? t('Disable offline receiving') : t('Authorize and enable offline receiving')}
        </Button>}
      </DialogFooter>
    </>
  );
}
