import { Copy, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useWallet } from '@/hooks/useWallet';
import { PUSH_SERVER } from '@/lib/push/client';
import { openAlbySubwallet, savedAlbyPairing } from '@/lib/wallet/albySubwallet';

export function AlbySubwalletDialog({ onClose, onManual }: { onClose: () => void; onManual: () => void }) {
  const { user } = useCurrentUser();
  const { configured, connectNwc } = useWallet();
  const [mode, setMode] = useState<'loading' | 'create' | 'reopen'>('loading');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<'hub' | 'activate'>();
  const [link, setLink] = useState<string>();
  const [noChannels, setNoChannels] = useState(false);
  const [copy, setCopy] = useState<'copied' | 'manual'>();
  const [showLink, setShowLink] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  const owner = user?.pubkey;

  useEffect(() => {
    let active = true;
    if (owner && PUSH_SERVER) {
      savedAlbyPairing(owner).then(saved => {
        if (active) setMode(saved ? 'reopen' : 'create');
      }).catch(() => {
        if (active) setError('Allow site storage in this browser and reopen Alby Hub to save a private pairing key.');
      });
    }
    return () => {
      active = false;
      operation.current?.abort();
    };
  }, [owner]);

  async function run(action: 'create' | 'reopen' | 'activate') {
    if (!user || operation.current || (action === 'create' && !consent)) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(action === 'activate' ? 'activate' : 'hub');
    setError('');
    setMessage('');
    try {
      if (action === 'activate') {
        if (!link || configured) return;
        await connectNwc(link);
        if (!controller.signal.aborted) onClose();
      } else {
        const pairing = await openAlbySubwallet(user, action === 'create', controller.signal, count => setNoChannels(count === 0));
        if (controller.signal.aborted) return;
        if (pairing) setLink(pairing);
        else {
          setMode('create');
          setMessage('There is no subwallet registered for this account yet.');
        }
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not open your subwallet.');
    } finally {
      if (!controller.signal.aborted) {
        operation.current = null;
        setBusy(undefined);
      }
    }
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopy('copied');
    } catch {
      setCopy('manual');
      setShowLink(true);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !operation.current) onClose(); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={!busy}
        onTouchStartCapture={event => { if (busy) event.stopPropagation(); }}>
        <DialogHeader>
          <DialogTitle>{link ? 'Connect to Alby Go' : 'Alby Hub subwallet'}</DialogTitle>
          <DialogDescription>
            Your Hub balance starts separately at zero. The nostr.buzz Hub owner controls these funds and can see transactions.
            You can spend once the owner funds the node, opens a payment channel and your subwallet has sats.
          </DialogDescription>
        </DialogHeader>
        {configured && <p className="text-sm">
          {configured === 'spark' ? 'Spark stays active in nostr.buzz.' : 'Your connected wallet stays active in nostr.buzz.'}
          {' '}Use the separate Hub link in Alby Go.
        </p>}
        {noChannels && <p role="status" className="rounded-lg bg-muted p-3 text-sm">
          The Hub reports that its node has no payment channels. The owner must open a channel before Lightning payments are available.
        </p>}
        {link ? (
          <>
            <p className="text-sm">Scan this QR in Alby Go or paste the connection link. Anyone with it can see transactions and spend the subwallet balance. Save a private copy for use on another device.</p>
            <div role="img" aria-label="Private Alby Go pairing QR code" className="mx-auto max-w-full rounded-xl bg-white p-3">
              <QRCodeCanvas value={link} size={256} className="block h-auto max-w-full" />
            </div>
            <Button disabled={!!busy} onClick={() => void copyLink()}><Copy /> Copy connection link</Button>
            {copy === 'copied' && <p role="status" className="text-sm">Connection link copied.</p>}
            <Button variant="ghost" aria-expanded={showLink} onClick={() => setShowLink(shown => !shown)}>
              {showLink ? 'Hide private link' : 'Show private link'}
            </Button>
            {showLink && <label className="space-y-2 text-sm">{copy === 'manual' ? 'Clipboard unavailable. Select and copy your private link.' : 'Private connection link'}
              <Input readOnly value={link} dir="ltr" spellCheck={false} onFocus={event => event.currentTarget.select()} />
            </label>}
            {!configured && <Button variant="outline" disabled={!!busy} onClick={() => void run('activate')}>
              {busy === 'activate' && <Loader2 className="motion-safe:animate-spin" />}
              {busy === 'activate' ? 'Checking balance…' : 'Use this wallet in nostr.buzz'}
            </Button>}
          </>
        ) : (
          <>
            {PUSH_SERVER ? (
              <>
                {mode === 'create' && <label className="flex items-start gap-3 text-sm">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={consent} disabled={!!busy}
                    onChange={event => setConsent(event.target.checked)} />
                  I agree to have the nostr.buzz Hub owner hold my subwallet funds.
                </label>}
                <Button disabled={mode === 'loading' || !!busy || (mode === 'create' && !consent)}
                  onClick={() => void run(mode === 'create' ? 'create' : 'reopen')}>
                  {busy === 'hub' && <Loader2 className="motion-safe:animate-spin" />}
                  {busy ? 'Contacting Alby Hub…' : mode === 'reopen' ? 'Reopen my Alby subwallet' : 'Create my Alby subwallet'}
                </Button>
                {mode === 'create' && <Button variant="ghost" disabled={!!busy} onClick={() => void run('reopen')}>Check for an existing subwallet</Button>}
              </>
            ) : <p className="text-sm">Hosted subwallet registration is disabled in this build.</p>}
            <Button variant="outline" disabled={!!busy} onClick={onManual}>Pair a connection from another Hub</Button>
          </>
        )}
        {message && <p role="status" className="text-sm">{message}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
