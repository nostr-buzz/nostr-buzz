import { Copy, Loader2, Pencil } from 'lucide-react';
import { type FormEvent, type ReactElement, useEffect, useId, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { Switch } from '@/components/ui/switch';
import { useSparkConnections } from '@/hooks/useSparkConnections';
import type { PaymentMode } from '@/lib/wallet/sparkConnections';
import { pairingLifetimeMs, type PairingStatus, type PairingUpdate, type SyncDetails } from '@/lib/wallet/sparkMobilePairing';

const paymentModes = {
  blocked: { label: 'Block payments', status: 'Payments blocked' },
  ask: { label: 'Ask me before each payment', status: 'Each payment needs approval' },
  automatic: { label: 'Allow automatic payments', status: 'Automatic payments allowed' },
} satisfies Record<PaymentMode, { label: string; status: string }>;

function PaymentAccessField({ value, onChange, disabled }: {
  value: PaymentMode; onChange: (mode: PaymentMode) => void; disabled?: boolean;
}) {
  const group = useId();
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2">
      <legend className="text-sm font-medium">Payment access</legend>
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
                  This app can spend your entire available balance without asking.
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

function ConnectionsContent({ creating, setCreating }: { creating: boolean; setCreating: (value: boolean) => void }) {
  const { connections, create, updateAccess, revoke, available } = useSparkConnections();
  const [name, setName] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('blocked');
  const [editing, setEditing] = useState<{ id: string; mode: PaymentMode } | null>(null);
  const [allowHistory, setAllowHistory] = useState(true);
  const [pairing, setPairing] = useState<{ id: string; name: string; link?: string }>();
  const [feedback, setFeedback] = useState('');
  const titleRef = useRef<HTMLHeadingElement>(null);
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
      setFeedback(error instanceof Error && error.message ? error.message : 'Could not create the connection. Try again.');
    } finally {
      setCreating(false);
    }
  }

  async function revokeConnection(id: string, appName: string) {
    try {
      await revoke(id);
      setFeedback(`Access revoked for ${appName}.`);
    } catch {
      setFeedback('Could not revoke access. Try again.');
    }
  }

  return (
    <DialogContent
      className="sm:max-w-md"
      showCloseButton={!creating}
      onTouchStartCapture={(event) => {
        // The mobile sheet animates away before it requests a close.
        if (creating) event.stopPropagation();
      }}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        titleRef.current?.focus();
      }}
    >
      {pairing && connections.some(app => app.id === pairing.id) ? (
        <PairingDetails {...pairing} />
      ) : (
        <>
          <DialogHeader>
            <DialogTitle ref={titleRef} tabIndex={-1}>Connected apps</DialogTitle>
            <DialogDescription>
              Apps can check your balance and create invoices while nostr.buzz is open with this Spark wallet active.
            </DialogDescription>
          </DialogHeader>
          {connections.length ? (
            <ul aria-label="Connected apps" className="divide-y rounded-xl border">
              {connections.map((app) => (
                <li key={app.id} className="grid grid-cols-[1fr_auto] items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold wrap-anywhere" dir="auto">{app.name}</p>
                    <button type="button"
                      className="flex min-h-11 items-center gap-2 text-start text-sm text-muted-foreground hover:text-foreground"
                      aria-label={`Edit payment access for ${app.name}: ${paymentModes[app.paymentMode].status}`}
                      aria-expanded={editing?.id === app.id}
                      onClick={() => setEditing(editing?.id === app.id ? null : { id: app.id, mode: app.paymentMode })}
                    >
                      {paymentModes[app.paymentMode].status} <Pencil className="size-3.5 shrink-0" />
                    </button>
                  </div>
                  <Button
                    variant="outline"
                    className="h-11 shrink-0 rounded-full"
                    aria-label={`Revoke access for ${app.name}`}
                    onClick={() => void revokeConnection(app.id, app.name)}
                  >
                    Revoke
                  </Button>
                  {editing?.id === app.id && (
                    <div className="col-span-2 space-y-2">
                      <PaymentAccessField value={editing.mode} onChange={mode => setEditing({ id: app.id, mode })} />
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                        <Button disabled={editing.mode === app.paymentMode} onClick={async () => {
                          try {
                            await updateAccess(app.id, { paymentMode: editing.mode });
                            setEditing(null);
                          } catch {
                            setFeedback('Could not change payment access. Try again.');
                          }
                        }}>Save access</Button>
                      </div>
                    </div>
                  )}
                  <label className="col-span-2 flex min-h-9 items-center justify-between gap-3 text-sm">
                    Share transaction history
                    <Switch
                      aria-label={`Share transaction history with ${app.name}`}
                      checked={app.allowHistory}
                      onCheckedChange={allowHistory => void updateAccess(app.id, { allowHistory }).catch(() => setFeedback('Could not change history access. Try again.'))}
                    />
                  </label>
                  <Button variant="outline" className="col-span-2" onClick={() => setPairing({ id: app.id, name: app.name })}>
                    Sync for this phone
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">No connected apps yet.</p>
          )}
          {available ? (
            <form className="space-y-4" onSubmit={createConnection}>
              <div className="space-y-2">
                <Label htmlFor={nameId}>App name</Label>
                <Input
                  id={nameId}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  disabled={creating}
                  required
                  maxLength={64}
                  autoComplete="off"
                  dir="auto"
                  placeholder="e.g. Podcast player"
                  className="h-11"
                />
              </div>
              <div className="flex items-center justify-between gap-4 rounded-xl border p-3">
                <div className="space-y-1">
                  <Label htmlFor={historyId}>Share transaction history</Label>
                  <p id={`${historyId}-hint`} className="text-sm text-muted-foreground">Let this app read your Lightning invoices and payments.</p>
                </div>
                <Switch id={historyId} checked={allowHistory} onCheckedChange={setAllowHistory}
                  aria-describedby={`${historyId}-hint`} disabled={creating} />
              </div>
              <PaymentAccessField value={paymentMode} onChange={setPaymentMode} disabled={creating} />
              <Button type="submit" disabled={!name.trim() || creating} className="h-11 w-full rounded-full">
                {creating && <Loader2 className="motion-safe:animate-spin" />}
                {creating ? 'Waiting for wallet relay…' : 'Create connection'}
              </Button>
            </form>
          ) : (
            <p role="status" className="rounded-xl bg-muted p-4 text-sm">
              App connections are unavailable in this browser. Open nostr.buzz directly in an up-to-date browser and activate this Spark wallet.
            </p>
          )}
          <p role="status" className="text-sm empty:hidden">{feedback}</p>
        </>
      )}
    </DialogContent>
  );
}

function PairingDetails({ id, name, link }: { id: string; name: string; link?: string }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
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

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopyState('copied');
    } catch {
      setCopyState('manual');
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="wrap-anywhere">{link ? 'Connect' : 'Sync'} <bdi>{name}</bdi></DialogTitle>
        <DialogDescription>
          {link ? 'Copy the link into the app’s Nostr Wallet Connect settings, or scan the QR code on another device. Anyone with the link has this app’s access.'
            : 'Switch to the connected app and refresh. To finish pairing, use the link you previously copied.'}
        </DialogDescription>
      </DialogHeader>
      <p role="status" className="rounded-xl bg-muted p-3 text-sm">
        {status === 'preparing' && 'Syncing wallet activity for this phone…'}
        {status === 'ready' && 'Ready. Leave this screen open and switch to your wallet app.'}
        {status === 'ready' && !sync && ' Reload nostr.buzz to enable balance and history sync on this phone.'}
        {status === 'ready' && sync && (
          <span className="mt-2 block">
            {sync.balance && (sync.history === 'synced' ? 'Balance and history synced' : 'Balance synced')}
            {!sync.balance && sync.history === 'synced' && 'History synced'}
            {(sync.balance || sync.history === 'synced') && <> at <time dateTime={new Date(sync.asOf).toISOString()}>{new Date(sync.asOf).toLocaleTimeString()}</time>. </>}
            {sync.recentCount !== undefined && `Includes the latest ${sync.recentCount} transactions. `}
            {!sync.balance && 'Balance unavailable. '}
            {sync.history === 'unavailable' && 'History unavailable.'}
            <span className="block">Available until {new Date(sync.asOf + pairingLifetimeMs).toLocaleTimeString()}.</span>
          </span>
        )}
        {status === 'ended' && 'The mobile pairing window has ended.'}
        {status === 'unavailable' && 'Mobile pairing is unavailable. Keep this wallet visible and connect from another device.'}
      </p>
      {(status === 'ended' || status === 'unavailable' || status === 'ready') && (
        <Button variant="outline" onClick={() => { setStatus('preparing'); setAttempt(value => value + 1); }}>Sync again</Button>
      )}
      {link && status !== 'preparing' && <div role="img" aria-label="Private wallet connection QR code" className="mx-auto max-w-full rounded-xl bg-white p-3">
        <QRCodeCanvas value={link} size={256} className="block max-w-full" />
      </div>}
      {link && <Button autoFocus disabled={status === 'preparing'} className="h-11 w-full rounded-full" onClick={copyLink}>
        <Copy /> Copy link
      </Button>}
      <p role="status" className="text-sm empty:hidden">
        {copyState === 'copied' && 'Link copied.'}
        {copyState === 'manual' && 'Clipboard unavailable. Select the link below and copy it manually.'}
      </p>
      {link && copyState === 'manual' && (
        <Input
          readOnly
          value={link}
          aria-label="Private connection link"
          dir="ltr"
          spellCheck={false}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
      <DialogClose asChild>
        <Button variant="outline" className="h-11 rounded-full">Done</Button>
      </DialogClose>
    </>
  );
}
