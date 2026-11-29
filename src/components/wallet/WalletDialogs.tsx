import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardPaste, Copy, Loader2 } from 'lucide-react';
import { getSatoshisAmountFromBolt11 } from 'nostr-tools/nip57';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/useToast';
import { useWallet } from '@/hooks/useWallet';
import type { WalletBackend } from '@/lib/wallet/types';
import { fetchLnurlPay, fetchZapInvoice, lnurlOf } from '@/lib/zap';

const ADDRESS = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}$/i;

async function readClipboard(): Promise<string> {
  try {
    return (await navigator.clipboard.readText()).trim();
  } catch {
    return '';
  }
}

async function copy(value: string, toast: ReturnType<typeof useToast>['toast'], label = 'Copied') {
  try {
    await navigator.clipboard.writeText(value);
    toast({ title: label });
  } catch {
    toast({ title: 'Could not copy', variant: 'destructive' });
  }
}

/** Paste a Nostr Wallet Connect string from Alby Hub, Primal, Coinos and others. */
export function ConnectNwcDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { connectNwc } = useWallet();
  const { toast } = useToast();
  const [uri, setUri] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const connect = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await connectNwc(uri);
      toast({ title: 'Wallet connected' });
      setUri('');
      onOpenChange(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not connect.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Connect a wallet</DialogTitle>
          <DialogDescription>
            In your wallet, create a Nostr Wallet Connect (NWC) connection and paste it here. It is stored encrypted on this device.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Textarea
            value={uri}
            onChange={(event) => setUri(event.target.value)}
            rows={4}
            dir="ltr"
            spellCheck={false}
            placeholder="nostr+walletconnect://…"
            aria-label="Connection string"
            aria-invalid={!!error}
            className="font-mono text-xs"
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <p className="text-xs text-muted-foreground">
            Works with{' '}
            <a href="https://albyhub.com" target="_blank" rel="noopener noreferrer" className="underline">
              Alby Hub
            </a>
            , Primal, Coinos, Rizful and other NWC wallets. Set a spending limit there for extra safety.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="rounded-full" onClick={() => void readClipboard().then((text) => text && setUri(text))}>
            <ClipboardPaste /> Paste
          </Button>
          <Button className="flex-1 rounded-full font-bold" disabled={!uri.trim() || busy} onClick={() => void connect()}>
            {busy && <Loader2 className="animate-spin" />} Connect
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type SendStep =
  | { name: 'input' }
  | { name: 'amount'; lnurl: string; label: string }
  | { name: 'confirm'; invoice: string; sats: number; label: string }
  | { name: 'paying'; sats: number }
  | { name: 'done'; sats: number; feeSats?: number; pending?: boolean };

/** Pay a Lightning invoice, a Lightning address or an LNURL. */
export function SendDialog({ open, onOpenChange, backend }: { open: boolean; onOpenChange: (open: boolean) => void; backend: WalletBackend }) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState('');
  const [amount, setAmount] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<SendStep>({ name: 'input' });

  const close = (value: boolean) => {
    onOpenChange(value);
    if (!value) {
      setStep({ name: 'input' });
      setInput('');
      setAmount('');
      setComment('');
      setError(undefined);
    }
  };

  const next = () => {
    setError(undefined);
    const text = input.trim().replace(/^lightning:/i, '');
    if (/^ln(bc|tb|bcrt)[0-9a-z]+$/i.test(text)) {
      let sats: number;
      try {
        sats = getSatoshisAmountFromBolt11(text.toLowerCase());
      } catch {
        setError("This invoice can't be read.");
        return;
      }
      if (!sats) {
        setError('This invoice has no amount. Ask for one with an amount.');
        return;
      }
      setStep({ name: 'confirm', invoice: text.toLowerCase(), sats, label: 'Lightning invoice' });
      return;
    }
    const lnurl = ADDRESS.test(text) ? lnurlOf({ lud16: text }) : /^lnurl/i.test(text) ? lnurlOf({ lud06: text }) : undefined;
    if (!lnurl) {
      setError('Paste a Lightning invoice or address (name@wallet.com).');
      return;
    }
    setStep({ name: 'amount', lnurl, label: ADDRESS.test(text) ? text : 'LNURL' });
  };

  const getInvoice = async (lnurl: string, label: string) => {
    const sats = Math.floor(Number(amount));
    if (!(sats > 0)) return;
    setBusy(true);
    setError(undefined);
    try {
      const pay = await fetchLnurlPay(lnurl, AbortSignal.timeout(10_000));
      const invoice = await fetchZapInvoice(pay, undefined, sats * 1000, comment.trim() || undefined);
      setStep({ name: 'confirm', invoice, sats, label });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not get an invoice.');
    } finally {
      setBusy(false);
    }
  };

  const pay = async (invoice: string, sats: number, label: string) => {
    setStep({ name: 'paying', sats });
    setError(undefined);
    try {
      const result = await backend.payInvoice(invoice);
      setStep({ name: 'done', sats, feeSats: result.feeSats, pending: result.pending });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The payment failed.');
      setStep({ name: 'confirm', invoice, sats, label });
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send</DialogTitle>
          <DialogDescription className="sr-only">Pay a Lightning invoice or address.</DialogDescription>
        </DialogHeader>

        {step.name === 'input' && (
          <div className="space-y-3">
            <Textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              rows={3}
              dir="ltr"
              spellCheck={false}
              placeholder="Invoice (lnbc…) or name@wallet.com"
              aria-label="Invoice or Lightning address"
              aria-invalid={!!error}
              className="font-mono text-sm"
            />
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button variant="outline" className="rounded-full" onClick={() => void readClipboard().then((text) => text && setInput(text))}>
                <ClipboardPaste /> Paste
              </Button>
              <Button className="flex-1 rounded-full font-bold" disabled={!input.trim()} onClick={next}>
                Next
              </Button>
            </div>
          </div>
        )}

        {step.name === 'amount' && (
          <div className="space-y-3">
            <p className="truncate text-sm text-muted-foreground">
              To <span className="font-semibold text-foreground">{step.label}</span>
            </p>
            <Input
              // Opened on purpose to type an amount.
              autoFocus
              inputMode="numeric"
              placeholder="Amount in sats"
              aria-label="Amount in sats"
              value={amount}
              onChange={(event) => setAmount(event.target.value.replace(/\D/g, '').slice(0, 9))}
              className="h-12 text-lg"
            />
            <Input placeholder="Note (optional)" aria-label="Note" maxLength={140} value={comment} onChange={(event) => setComment(event.target.value)} dir="auto" />
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button className="h-11 w-full rounded-full font-bold" disabled={!(Number(amount) > 0) || busy} onClick={() => void getInvoice(step.lnurl, step.label)}>
              {busy && <Loader2 className="animate-spin" />} Continue
            </Button>
          </div>
        )}

        {(step.name === 'confirm' || step.name === 'paying') && (
          <div className="space-y-4 text-center">
            <p className="font-display text-4xl font-extrabold tabular-nums">
              {step.sats.toLocaleString()} <span className="text-lg font-bold text-muted-foreground">sats</span>
            </p>
            {step.name === 'confirm' && <p className="truncate text-sm text-muted-foreground">To {step.label}</p>}
            {step.name === 'confirm' && backend.estimateFee && <FeeLine backend={backend} invoice={step.invoice} />}
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button
              className="h-12 w-full rounded-full text-base font-bold"
              disabled={step.name === 'paying'}
              onClick={() => step.name === 'confirm' && void pay(step.invoice, step.sats, step.label)}
            >
              {step.name === 'paying' && <Loader2 className="animate-spin" />}
              {step.name === 'paying' ? 'Paying…' : 'Pay'}
            </Button>
          </div>
        )}

        {step.name === 'done' && (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-emerald-500 text-white">
              <Check className="size-7" />
            </span>
            <p className="font-display text-xl font-bold">
              {step.pending ? 'Sending' : 'Sent'} {step.sats.toLocaleString()} sats
            </p>
            {step.pending && <p className="text-sm text-muted-foreground">It will finish in a moment.</p>}
            {step.feeSats !== undefined && <p className="text-sm text-muted-foreground">Fee: {step.feeSats.toLocaleString()} sats</p>}
            <Button variant="outline" className="rounded-full" onClick={() => close(false)}>
              Done
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The fee the wallet expects, shown before paying. */
function FeeLine({ backend, invoice }: { backend: WalletBackend; invoice: string }) {
  const fee = useQuery({
    queryKey: ['wallet', 'fee', invoice],
    queryFn: () => backend.estimateFee?.(invoice) ?? Promise.resolve(0),
    staleTime: 30_000,
    retry: false,
  });
  if (fee.isLoading) return <p className="text-sm text-muted-foreground">Checking the fee…</p>;
  if (fee.isError) return <p className="text-sm text-destructive">{fee.error instanceof Error ? fee.error.message : "This invoice can't be paid."}</p>;
  return <p className="text-sm text-muted-foreground">{fee.data ? `Fee: ${fee.data.toLocaleString()} sats` : 'No fee'}</p>;
}

/** Create an invoice to get paid, and notice when it is paid. */
export function ReceiveDialog({ open, onOpenChange, backend }: { open: boolean; onOpenChange: (open: boolean) => void; backend: WalletBackend }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [invoice, setInvoice] = useState<{ value: string; sats: number; since: number }>();
  const [paid, setPaid] = useState(false);

  const close = (value: boolean) => {
    onOpenChange(value);
    if (!value) {
      setInvoice(undefined);
      setPaid(false);
      setAmount('');
      setNote('');
      setError(undefined);
    }
  };

  const create = async () => {
    const sats = Math.floor(Number(amount));
    if (!(sats > 0)) return;
    setBusy(true);
    setError(undefined);
    try {
      const value = await backend.makeInvoice(sats, note.trim() || undefined);
      setInvoice({ value, sats, since: Math.floor(Date.now() / 1000) - 60 });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not create an invoice.');
    } finally {
      setBusy(false);
    }
  };

  // Watch the history for the payment.
  useEffect(() => {
    if (!invoice || paid) return;
    let stopped = false;
    const check = async () => {
      try {
        const txs = await backend.listTransactions(10);
        if (stopped) return;
        if (txs.some((tx) => tx.direction === 'incoming' && tx.status === 'completed' && tx.amountSats === invoice.sats && tx.createdAt >= invoice.since)) {
          setPaid(true);
          void queryClient.invalidateQueries({ queryKey: ['wallet'] });
        }
      } catch {
        // Some wallets don't share their history; the invoice still works.
      }
    };
    const timer = setInterval(() => void check(), 3000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [invoice, paid, backend, queryClient]);

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Receive</DialogTitle>
          <DialogDescription className="sr-only">Create a Lightning invoice.</DialogDescription>
        </DialogHeader>

        {!invoice && (
          <div className="space-y-3">
            {backend.lightningAddress && (
              <button
                type="button"
                onClick={() => void copy(backend.lightningAddress ?? '', toast, 'Address copied')}
                className="flex w-full items-center gap-3 rounded-xl border bg-muted/40 px-3 py-2.5 text-left hover:bg-accent"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-xs text-muted-foreground">Your Lightning address</span>
                  <span className="block truncate font-semibold" dir="ltr">
                    {backend.lightningAddress}
                  </span>
                </span>
                <Copy className="size-4 shrink-0 text-muted-foreground" />
              </button>
            )}
            <Input
              inputMode="numeric"
              placeholder="Amount in sats"
              aria-label="Amount in sats"
              value={amount}
              onChange={(event) => setAmount(event.target.value.replace(/\D/g, '').slice(0, 9))}
              className="h-12 text-lg"
            />
            <Input placeholder="Note (optional)" aria-label="Note" maxLength={140} value={note} onChange={(event) => setNote(event.target.value)} dir="auto" />
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button className="h-11 w-full rounded-full font-bold" disabled={!(Number(amount) > 0) || busy} onClick={() => void create()}>
              {busy && <Loader2 className="animate-spin" />} Create invoice
            </Button>
          </div>
        )}

        {invoice && !paid && (
          <div className="flex flex-col items-center gap-4">
            <QRCodeCanvas value={`lightning:${invoice.value}`} size={220} className="rounded-xl bg-white p-2" />
            <p className="font-display text-2xl font-extrabold tabular-nums">{invoice.sats.toLocaleString()} sats</p>
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Waiting for payment
            </p>
            <Button variant="outline" className="w-full rounded-full" onClick={() => void copy(invoice.value, toast, 'Invoice copied')}>
              <Copy /> Copy invoice
            </Button>
          </div>
        )}

        {paid && invoice && (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-emerald-500 text-white">
              <Check className="size-7" />
            </span>
            <p className="font-display text-xl font-bold">Received {invoice.sats.toLocaleString()} sats</p>
            <Button variant="outline" className="rounded-full" onClick={() => close(false)}>
              Done
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
