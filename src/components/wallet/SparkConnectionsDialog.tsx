import { Copy, Loader2 } from 'lucide-react';
import { type FormEvent, type ReactElement, useId, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { Switch } from '@/components/ui/switch';
import { useSparkConnections } from '@/hooks/useSparkConnections';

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
  const { connections, create, setHistory, revoke, available } = useSparkConnections();
  const [name, setName] = useState('');
  const [allowPayments, setAllowPayments] = useState(false);
  const [allowHistory, setAllowHistory] = useState(true);
  const [link, setLink] = useState('');
  const [feedback, setFeedback] = useState('');
  const titleRef = useRef<HTMLHeadingElement>(null);
  const nameId = useId();
  const paymentsId = useId();
  const historyId = useId();

  async function createConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!available || creating || !name.trim()) return;
    setCreating(true);
    setFeedback('');
    try {
      setLink(await create(name.trim(), { allowPayments, allowHistory }));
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
      {link ? (
        <PairingDetails name={name.trim()} link={link} />
      ) : (
        <>
          <DialogHeader>
            <DialogTitle ref={titleRef} tabIndex={-1}>Connected apps</DialogTitle>
            <DialogDescription>
              Apps can check your balance and create invoices while nostr.buzz is open with this Spark wallet active.
              Bring nostr.buzz to the foreground to approve each payment.
            </DialogDescription>
          </DialogHeader>
          {connections.length ? (
            <ul aria-label="Connected apps" className="divide-y rounded-xl border">
              {connections.map((app) => (
                <li key={app.id} className="grid grid-cols-[1fr_auto] items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold wrap-anywhere" dir="auto">{app.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {app.allowPayments ? 'Each payment needs approval' : 'Spending off'}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    className="h-11 shrink-0 rounded-full"
                    aria-label={`Revoke access for ${app.name}`}
                    onClick={() => void revokeConnection(app.id, app.name)}
                  >
                    Revoke
                  </Button>
                  <label className="col-span-2 flex min-h-9 items-center justify-between gap-3 text-sm">
                    Share transaction history
                    <Switch
                      aria-label={`Share transaction history with ${app.name}`}
                      checked={app.allowHistory}
                      onCheckedChange={enabled => void setHistory(app.id, enabled).catch(() => setFeedback('Could not change history access. Try again.'))}
                    />
                  </label>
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
              <div className="flex items-center justify-between gap-4 rounded-xl border p-3">
                <div className="space-y-1">
                  <Label htmlFor={paymentsId}>Allow payment requests</Label>
                  <p id={`${paymentsId}-hint`} className="text-sm text-muted-foreground">You must approve every payment.</p>
                </div>
                <Switch
                  id={paymentsId}
                  checked={allowPayments}
                  onCheckedChange={setAllowPayments}
                  aria-describedby={`${paymentsId}-hint`}
                  disabled={creating}
                />
              </div>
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

function PairingDetails({ name, link }: { name: string; link: string }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');

  async function copyLink() {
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
        <DialogTitle className="wrap-anywhere">Connect <bdi>{name}</bdi></DialogTitle>
        <DialogDescription>
          On this device, copy the link into the app’s Nostr Wallet Connect settings. On another device, scan the QR code.
          Keep both private. Anyone with the link has this app’s access.
        </DialogDescription>
      </DialogHeader>
      <div role="img" aria-label="Private wallet connection QR code" className="mx-auto max-w-full rounded-xl bg-white p-3">
        <QRCodeCanvas value={link} size={256} className="block max-w-full" />
      </div>
      <Button autoFocus className="h-11 w-full rounded-full" onClick={copyLink}>
        <Copy /> Copy link
      </Button>
      <p role="status" className="text-sm empty:hidden">
        {copyState === 'copied' && 'Link copied.'}
        {copyState === 'manual' && 'Clipboard unavailable. Select the link below and copy it manually.'}
      </p>
      {copyState === 'manual' && (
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
