import { Loader2, Pencil } from 'lucide-react';
import { type FormEvent, type ReactElement, useEffect, useId, useRef, useState } from 'react';

import { RelativeTime } from '@/components/RelativeTime';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, PageTabsList, PageTabsTrigger } from '@/components/ui/tabs';
import { HostedConnectionsPanel } from '@/components/wallet/HostedConnectionsPanel';
import { WalletPairingLink } from '@/components/wallet/WalletPairingLink';
import { useSparkConnections } from '@/hooks/useSparkConnections';
import type { PaymentMode } from '@/lib/wallet/sparkConnections';
import { pairingLifetimeMs, type PairingStatus, type PairingUpdate, type SyncDetails } from '@/lib/wallet/sparkMobilePairing';

import { t, tf } from '@/lib/i18n';
const paymentModes = {
  blocked: { label: t('Block payments'), status: t('Payments blocked') },
  ask: { label: t('Ask me before each payment'), status: t('Each payment needs approval') },
  automatic: { label: t('Allow automatic payments'), status: t('Automatic payments allowed') },
} satisfies Record<PaymentMode, { label: string; status: string }>;

function PaymentAccessField({ value, onChange, disabled }: {
  value: PaymentMode; onChange: (mode: PaymentMode) => void; disabled?: boolean;
}) {
  const group = useId();
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2">
      <legend className="text-sm font-medium">{t('Payment access')}</legend>
      <div className="divide-y rounded-xl border">
        {(['blocked', 'ask', 'automatic'] as const).map(mode => (
          <label key={mode} className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
            <input
              type="radio" name={group} value={mode} checked={value === mode} onChange={() => onChange(mode)}
              aria-labelledby={group + mode} aria-describedby={mode === 'automatic' ? group + '-limit' : undefined}
              className="size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
            <span className="text-sm">
              <span id={group + mode} className="font-medium">{paymentModes[mode].label}</span>
              {mode === 'automatic' && (
                <span id={group + '-limit'} className="block text-muted-foreground">
                  {t('This app can spend your entire available balance without asking.')}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function SparkConnectionsDialog({ children }: { children: ReactElement }) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!creating) setOpen(next); }}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      {open && <ConnectionsContent creating={creating} setCreating={setCreating} />}
    </Dialog>
  );
}

interface CreationState { creating: boolean; setCreating: (value: boolean) => void }

function ConnectionsContent(props: CreationState) {
  const { creating } = props;
  const deviceTab = useRef<HTMLButtonElement>(null);
  return (
    <DialogContent
      className="sm:max-w-md [&>[data-slot=dialog-close]]:top-6"
      showCloseButton={!creating}
      onTouchStartCapture={(event) => {
        // Keep the sheet stationary while the connection is being created.
        if (creating) event.stopPropagation();
      }}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        deviceTab.current?.focus();
      }}
    >
      <Tabs defaultValue="device" className="min-h-0 gap-4">
        <PageTabsList aria-label={t('Connection host')} className="me-8">
          <PageTabsTrigger value="device" ref={deviceTab} disabled={creating}>{t('This device')}</PageTabsTrigger>
          <PageTabsTrigger value="hosted" disabled={creating}>{t('Hosted by nostr.buzz')}</PageTabsTrigger>
        </PageTabsList>
        <TabsContent value="device" className="flex min-h-0 min-w-0 flex-auto flex-col data-[state=inactive]:hidden gap-4">
          <DeviceConnectionsContent {...props} />
        </TabsContent>
        <TabsContent value="hosted" className="flex min-h-0 min-w-0 flex-auto flex-col data-[state=inactive]:hidden gap-4">
          <HostedConnectionsPanel {...props} />
        </TabsContent>
      </Tabs>
    </DialogContent>
  );
}

function DeviceConnectionsContent({ creating, setCreating }: CreationState) {
  const { connections, create, updateAccess, revoke, available } = useSparkConnections();
  const [name, setName] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('blocked');
  const [editing, setEditing] = useState<{ id: string; mode: PaymentMode } | null>(null);
  const [allowHistory, setAllowHistory] = useState(true);
  const [pairing, setPairing] = useState<{ id: string; name: string; link?: string }>();
  const [feedback, setFeedback] = useState('');
  const formId = useId();
  const nameId = useId();
  const historyId = useId();

  async function createConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!available || creating || !name.trim()) return;
    setCreating(true);
    setFeedback('');
    try {
      const link = await create(name.trim(), { paymentMode, allowHistory });
      setPairing({ id: new URL(link).hostname, name: name.trim(), link });
    } catch (error) {
      setFeedback(error instanceof Error && error.message ? error.message : t('Could not create the connection. Try again.'));
    } finally {
      setCreating(false);
    }
  }

  async function revokeConnection(id: string, appName: string) {
    try {
      await revoke(id);
      setFeedback(tf('Access revoked for {name}.', { name: appName }));
    } catch {
      setFeedback(t('Could not revoke access. Try again.'));
    }
  }

  return (
    <>
      {pairing && connections.some(app => app.id === pairing.id) ? (
        <PairingDetails {...pairing} />
      ) : (
        <>
          <DialogHeader>
            <DialogTitle>{t('Connected apps')}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <DialogDescription>
              {t('Apps can check your balance and create invoices while nostr.buzz is open with this Spark wallet active.')}
            </DialogDescription>
            {connections.length ? (
              <ul aria-label={t('Connected apps')} className="divide-y rounded-xl border">
                {connections.map((app) => (
                  <li key={app.id} className="grid grid-cols-[1fr_auto] items-center gap-3 p-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold wrap-anywhere" dir="auto">{app.name}</p>
                      <button type="button"
                        className="flex min-h-11 items-center gap-2 text-start text-sm text-muted-foreground hover:text-foreground"
                        aria-label={tf('Edit payment access for {name}: {status}', { name: app.name, status: paymentModes[app.paymentMode].status })}
                        aria-expanded={editing?.id === app.id}
                        onClick={() => setEditing(editing?.id === app.id ? null : { id: app.id, mode: app.paymentMode })}
                      >
                        {paymentModes[app.paymentMode].status} <Pencil className="size-3.5 shrink-0" />
                      </button>
                    </div>
                    <Button
                      variant="outline"
                      className="h-11 shrink-0 rounded-full"
                      aria-label={tf('Revoke access for {name}', { name: app.name })}
                      onClick={() => void revokeConnection(app.id, app.name)}
                    >
                      {t('Revoke')}
                    </Button>
                    {editing?.id === app.id && (
                      <div className="col-span-2 space-y-2">
                        <PaymentAccessField value={editing.mode} onChange={mode => setEditing({ id: app.id, mode })} />
                        <div className="flex justify-end gap-2">
                          <Button variant="ghost" onClick={() => setEditing(null)}>{t('Cancel')}</Button>
                          <Button disabled={editing.mode === app.paymentMode} onClick={async () => {
                            try {
                              await updateAccess(app.id, { paymentMode: editing.mode });
                              setEditing(null);
                            } catch {
                              setFeedback(t('Could not change payment access. Try again.'));
                            }
                          }}>{t('Save access')}</Button>
                        </div>
                      </div>
                    )}
                    <label className="col-span-2 flex min-h-9 items-center justify-between gap-3 text-sm">
                      {t('Share transaction history')}
                      <Switch
                        aria-label={tf('Share transaction history with {name}', { name: app.name })}
                        checked={app.allowHistory}
                        onCheckedChange={allowHistory => void updateAccess(app.id, { allowHistory }).catch(() => setFeedback(t('Could not change history access. Try again.')))}
                      />
                    </label>
                    <Button variant="outline" className="col-span-2" onClick={() => setPairing({ id: app.id, name: app.name })}>
                      {t('Sync for this phone')}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">{t('No connected apps yet.')}</p>
            )}
            {available ? (
              <form id={formId} className="space-y-4" onSubmit={createConnection}>
                <div className="space-y-2">
                  <Label htmlFor={nameId}>{t('App name')}</Label>
                  <Input
                    id={nameId}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    disabled={creating}
                    required
                    maxLength={64}
                    autoComplete="off"
                    dir="auto"
                    placeholder={t('e.g. Podcast player')}
                    className="h-11"
                  />
                </div>
                <div className="flex items-center justify-between gap-4 rounded-xl border p-3">
                  <div className="space-y-1">
                    <Label htmlFor={historyId}>{t('Share transaction history')}</Label>
                    <p id={`${historyId}-hint`} className="text-sm text-muted-foreground">{t('Let this app read your Lightning invoices, payments, and shared payment or zap messages.')}</p>
                  </div>
                  <Switch id={historyId} checked={allowHistory} onCheckedChange={setAllowHistory}
                    aria-describedby={`${historyId}-hint`} disabled={creating} />
                </div>
                <PaymentAccessField value={paymentMode} onChange={setPaymentMode} disabled={creating} />
              </form>
            ) : (
              <p role="status" className="rounded-xl bg-muted p-4 text-sm">
                {t('App connections are unavailable in this browser. Open nostr.buzz directly in an up-to-date browser and activate this Spark wallet.')}
              </p>
            )}
            <p role="status" className="text-sm empty:hidden">{feedback}</p>
          </DialogBody>
          {available && (
            <DialogFooter>
              <Button type="submit" form={formId} disabled={!name.trim() || creating} className="h-11 w-full rounded-full">
                {creating && <Loader2 className="motion-safe:animate-spin" />}
                {creating ? t('Waiting for wallet relay…') : t('Create connection')}
              </Button>
            </DialogFooter>
          )}
        </>
      )}
    </>
  );
}

function PairingDetails({ id, name, link }: { id: string; name: string; link?: string }) {
  const { preparePairing } = useSparkConnections();
  const [status, setStatus] = useState<PairingStatus>('preparing');
  const [sync, setSync] = useState<SyncDetails>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const update: PairingUpdate = (value, details) => {
      if (!controller.signal.aborted) { setStatus(value); setSync(details); }
    };
    void preparePairing(id, controller.signal, update).catch(() => update('unavailable'));
    return () => controller.abort();
  }, [id, preparePairing, attempt]);

  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === 'visible' && (status === 'ended' ||
          (sync && Date.now() - sync.asOf >= 30_000))) {
        setStatus('preparing');
        setAttempt(value => value + 1);
      }
    };
    document.addEventListener('visibilitychange', onReturn);
    return () => document.removeEventListener('visibilitychange', onReturn);
  }, [status, sync]);

  return (
    <>
      <DialogHeader>
        <DialogTitle className="truncate">{link ? t('Connect') : t('Sync')} <bdi>{name}</bdi></DialogTitle>
      </DialogHeader>
      <WalletPairingLink link={link} preparing={status === 'preparing'}>
        <DialogDescription>
          {link ? t('Copy the link into the app’s Nostr Wallet Connect settings, or scan the QR code on another device. Anyone with the link has this app’s access.')
            : t('Switch to the connected app and refresh. To finish pairing, use the link you previously copied.')}
        </DialogDescription>
        <p role="status" className="rounded-xl bg-muted p-3 text-sm">
          {status === 'preparing' && t('Syncing wallet activity for this phone…')}
          {status === 'ready' && t('Ready. Leave this screen open and switch to your wallet app.')}
          {status === 'ready' && !sync && t(' Reload nostr.buzz to enable balance and history sync on this phone.')}
          {status === 'ready' && sync && (
            <span className="mt-2 block">
              {sync.balance && (sync.history === 'synced' ? t('Balance and history synced') : t('Balance synced'))}
              {!sync.balance && sync.history === 'synced' && t('History synced')}
              {(sync.balance || sync.history === 'synced') && <> <RelativeTime seconds={sync.asOf / 1000} />. </>}
              {sync.recentCount !== undefined && tf('Includes the latest {n} transactions. ', { n: sync.recentCount })}
              {!sync.balance && t('Balance unavailable. ')}
              {sync.history === 'unavailable' && t('History unavailable.')}
              <span className="block">{t('Pairing expires')}{' '}<RelativeTime seconds={(sync.asOf + pairingLifetimeMs) / 1000} />.</span>
            </span>
          )}
          {status === 'ended' && t('The mobile pairing window has ended.')}
          {status === 'unavailable' && t('Mobile pairing is unavailable. Keep this wallet visible and connect from another device.')}
        </p>
        {(status === 'ended' || status === 'unavailable' || status === 'ready') && (
          <Button variant="outline" onClick={() => { setStatus('preparing'); setAttempt(value => value + 1); }}>{t('Sync again')}</Button>
        )}
      </WalletPairingLink>
    </>
  );
}
