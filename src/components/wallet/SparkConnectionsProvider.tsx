import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogBody, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { SparkConnectionsContext } from '@/hooks/useSparkConnections';
import {
  grantPrefix, listGrants, newGrant, readGrant, revokeGrant, stopMobilePairing, walletIsCurrent,
  type SparkAccess, type SparkConnection, type SparkConnectionIdentity,
} from '@/lib/wallet/sparkConnections';
import { ScrollArea } from '@/components/ui/scroll-area';
import { NwcMethodError } from '@/lib/wallet/sparkNwcMethods';
import { prepareMobilePairing, type PairingUpdate } from '@/lib/wallet/sparkMobilePairing';
import { announceConnection, type ApproveSparkPayment, refreshSparkConnectionInfo, serveSparkConnection } from '@/lib/wallet/sparkNwcService';
import type { WalletBackend } from '@/lib/wallet/types';

import { t, tf } from '@/lib/i18n';
const changed = 'nostr-buzz:nwc-apps-changed';
function subscribe(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith('nostr-buzz:wallet:') || (event.key.startsWith('nostr-buzz:nwc:') && event.key.includes(':app:'))) notify();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(changed, notify);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(changed, notify);
  };
}

function ConnectionListener({ wallet, identity, id, infoUpdatedAt, approve }: SparkConnection & {
  wallet: WalletBackend; identity: SparkConnectionIdentity; approve: ApproveSparkPayment;
}) {
  useEffect(() => {
    const controller = new AbortController();
    void serveSparkConnection(identity, id, wallet, approve, controller.signal).catch(() => undefined);
    return () => controller.abort();
  }, [identity, wallet, id, approve]);
  useEffect(() => {
    if (!infoUpdatedAt) return;
    const controller = new AbortController();
    void refreshSparkConnectionInfo(identity, id, infoUpdatedAt, controller.signal).catch(() => undefined);
    return () => controller.abort();
  }, [identity, id, infoUpdatedAt]);
  return null;
}

interface Confirmation {
  details: Parameters<ApproveSparkPayment>[0];
  finish(approved: boolean): void;
}

export function SparkConnectionsProvider({ wallet, identity, children }: {
  wallet: WalletBackend | null; identity?: SparkConnectionIdentity; children: ReactNode;
}) {
  const snapshot = useSyncExternalStore(subscribe, () => identity ? JSON.stringify(listGrants(identity)) : '[]');
  const connections = useMemo(() => JSON.parse(snapshot) as SparkConnection[], [snapshot]);
  const session = useRef<AbortController | null>(null);
  const pending = useRef<Confirmation | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  useEffect(() => {
    const prompt = pending.current;
    if (prompt && !connections.some(app => app.id === prompt.details.id && app.paymentMode === 'ask')) {
      prompt.finish(false);
    }
  }, [connections]);

  useEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    return () => {
      controller.abort();
      pending.current?.finish(false);
    };
  }, [identity]);

  const approve = useCallback<ApproveSparkPayment>((details, signal) => new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new NwcMethodError('RESTRICTED', 'The request expired.'));
    if (pending.current) return reject(new NwcMethodError('RATE_LIMITED', 'Another payment is awaiting approval.'));
    const cancel = () => finish(false);
    function finish(approved: boolean) {
      if (pending.current?.finish !== finish) return;
      signal.removeEventListener('abort', cancel);
      pending.current = null;
      setConfirmation(null);
      if (approved && !signal.aborted) resolve();
      else reject(new NwcMethodError('RESTRICTED', 'The payment was not approved.'));
    }
    signal.addEventListener('abort', cancel, { once: true });
    pending.current = { details, finish };
    setConfirmation(pending.current);
  }), []);

  const create = async (name: string, access: SparkAccess) => {
    const signal = session.current?.signal;
    if (!identity || !signal || signal.aborted || !walletIsCurrent(identity)) throw new Error(t('Open your Spark wallet to connect an app.'));
    const { grant, signer, uri } = await newGrant(identity, name, access);
    try {
      await announceConnection(signer, grant, signal);
    } catch {
      throw new Error(t('Could not reach the wallet relay. Check your connection and try again.'));
    }
    if (signal.aborted || !walletIsCurrent(identity)) throw new Error(t('The wallet changed. Open it again.'));
    localStorage.setItem(grantPrefix(identity.account, identity.instance) + grant.id, JSON.stringify(grant));
    window.dispatchEvent(new Event(changed));
    return uri;
  };
  const preparePairing = useCallback(async (id: string, signal: AbortSignal, onStatus: PairingUpdate) => {
    if (!identity || !wallet) throw new Error(t('Open your Spark wallet to pair.'));
    await prepareMobilePairing(identity, wallet, id, signal, onStatus);
  }, [identity, wallet]);
  async function updateAccess(id: string, change: Partial<SparkAccess>) {
    if (!identity) throw new Error(t('Open your Spark wallet to change access.'));
    await navigator.locks.request('nostr-buzz:nwc:edit:' + id, () => {
      const grant = readGrant(identity, id);
      if (!grant || !walletIsCurrent(identity)) throw new Error(t('This connection is no longer active.'));
      const paymentMode = change.paymentMode ?? grant.paymentMode;
      const allowHistory = change.allowHistory ?? grant.allowHistory;
      if (grant.paymentMode === paymentMode && grant.allowHistory === allowHistory) return;
      const infoUpdatedAt = Math.max(Math.floor(Date.now() / 1000), grant.infoUpdatedAt ?? 0) + 1;
      localStorage.setItem(grantPrefix(identity.account, identity.instance) + id, JSON.stringify({ ...grant, paymentMode, allowHistory, infoUpdatedAt }));
      stopMobilePairing(id);
      window.dispatchEvent(new Event(changed));
    });
  }

  async function revoke(id: string) {
    if (!identity) return;
    await navigator.locks.request('nostr-buzz:nwc:edit:' + id, () => revokeGrant(identity.account, identity.instance, id));
    window.dispatchEvent(new Event(changed));
  }

  return (
    <SparkConnectionsContext.Provider value={{ available: !!identity && walletIsCurrent(identity), connections, create, preparePairing, updateAccess, revoke }}>
      {children}
      {identity && wallet && connections.map(grant => (
        <ConnectionListener key={grant.id} {...grant} identity={identity} wallet={wallet} approve={approve} />
      ))}
      <AlertDialog open={!!confirmation} onOpenChange={open => { if (!open) confirmation?.finish(false); }}>
        {confirmation && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{tf('Approve payment from {app}?', { app: confirmation.details.app })}</AlertDialogTitle>
            </AlertDialogHeader>
            <AlertDialogBody>
              <AlertDialogDescription>
                {tf('Send {sats} sats from your Spark wallet, with a maximum fee of {fee} sats.', { sats: confirmation.details.sats.toLocaleString(), fee: confirmation.details.feeSats.toLocaleString() })}
              </AlertDialogDescription>
              <details className="min-w-0 text-sm">
                <summary className="cursor-pointer font-medium">{t('Lightning invoice')}</summary>
                <ScrollArea asChild className="mt-2">
                  <p className="max-h-24 break-all font-mono text-xs" dir="ltr">{confirmation.details.invoice}</p>
                </ScrollArea>
              </details>
            </AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => confirmation.finish(false)}>{t('Decline')}</AlertDialogCancel>
              <AlertDialogAction onClick={() => confirmation.finish(true)}>{t('Approve payment')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </SparkConnectionsContext.Provider>
  );
}
