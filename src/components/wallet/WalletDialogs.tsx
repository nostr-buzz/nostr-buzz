import { bech32 } from '@scure/base';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ClipboardPaste, Copy, Loader2, ScanLine } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { QrScanner } from '@/components/QrScanner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/useToast';
import { useWallet } from '@/hooks/useWallet';
import { invoiceExpiresAt, invoiceMsats } from '@/lib/wallet/bolt11';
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

/** Import the private connection supplied by the wallet owner. */
export function ConnectNwcDialog({ open, onOpenChange, albyHub = false }: {
  open: boolean; onOpenChange: (open: boolean) => void; albyHub?: boolean;
}) {
  const { configured, connectNwc } = useWallet();
  const { toast } = useToast();
  const [uri, setUri] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const close = (next: boolean) => {
    if (busy) return;
    if (!next) {
      setUri('');
      setError(undefined);
    }
    onOpenChange(next);
  };

  const connect = async () => {
    if (configured || busy || !uri.trim()) return;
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
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md" showCloseButton={!busy}
        onTouchStartCapture={event => { if (busy) event.stopPropagation(); }}>
        <DialogHeader>
          <DialogTitle>{albyHub ? 'Pair with Alby Hub' : 'Connect a wallet'}</DialogTitle>
          <DialogDescription>
            {albyHub ? 'Use a private connection issued by a running Alby Hub.'
              : 'Create a Nostr Wallet Connect connection in your wallet and paste its secret here.'}
          </DialogDescription>
        </DialogHeader>
        {albyHub && (
          <div className="space-y-3 text-sm">
            <p><strong>Own a Hub?</strong> Open Connections, choose Add Connection and name it nostr.buzz.
              Allow balance checks for pairing. Choose the payment permissions and budget you want, then copy the connection secret.</p>
            <p><strong>Joining someone’s Hub?</strong> Ask its owner for your own sub-wallet connection secret.
              The owner manages its funds and can see its transactions.</p>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <a href="https://getalby.com/alby-hub" target="_blank" rel="noopener noreferrer" className="underline">Set up Alby Hub</a>
              <a href="https://guides.getalby.com/user-guide/alby-hub/sub-wallets" target="_blank" rel="noopener noreferrer" className="underline">Sub-wallet guide</a>
            </div>
          </div>
        )}
        {configured ? (
          <div className="rounded-xl border bg-muted/40 p-4 text-sm">
            {configured === 'spark'
              ? 'This account already uses a Spark wallet on this device. To switch, back up its recovery phrase and use Disconnect wallet first.'
              : 'This account already has a connected wallet on this device. To switch, use Disconnect wallet first.'}
          </div>
        ) : (
          <form className="space-y-3" onSubmit={event => { event.preventDefault(); void connect(); }}>
            <label className="block space-y-2 text-sm font-medium">
              <span>{albyHub ? 'Hub connection secret' : 'Connection string'}</span>
              <Input
                type="password" value={uri} onChange={event => setUri(event.target.value)}
                dir="ltr" spellCheck={false} autoComplete="off" autoCapitalize="none" autoCorrect="off"
                placeholder="nostr+walletconnect://…" disabled={busy} aria-invalid={!!error}
              />
            </label>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button type="button" variant="outline" disabled={busy} className="rounded-full" onClick={async () => {
                const text = await readClipboard();
                if (text) { setUri(text); setError(undefined); }
                else setError('Paste the connection secret directly into the field.');
              }}>
                <ClipboardPaste /> Paste
              </Button>
              <Button type="submit" className="flex-1 rounded-full font-bold" disabled={!uri.trim() || busy}>
                {busy && <Loader2 className="motion-safe:animate-spin" />}
                {busy ? 'Checking balance…' : 'Connect wallet'}
              </Button>
            </div>
          </form>
        )}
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

function invoiceError(invoice: string): string | undefined {
  const expiresAt = invoiceExpiresAt(invoice);
  if (expiresAt === undefined) return "This invoice can't be read.";
  if (expiresAt <= Date.now() / 1000) return 'This invoice has expired. Ask for a new one.';
}

/** Read a destination locally. BIP21's Lightning option contains a BOLT11 invoice. */
function paymentRequest(raw: string): { value: string; step: Extract<SendStep, { name: 'amount' | 'confirm' }> } {
  const trimmed = raw.trim();
  let value = trimmed.replace(/^lightning:(?:\/\/)?/i, '');
  const bitcoin = /^bitcoin:/i.test(trimmed);
  if (bitcoin) {
    const invoices: string[] = [];
    for (const [key, param] of new URL(trimmed).searchParams) {
      if (/^(?:req-)?lightning$/i.test(key)) invoices.push(param);
      else if (/^req-/i.test(key)) throw new Error('This Bitcoin request has unsupported required options.');
    }
    if (invoices.length !== 1 || !invoices[0]) throw new Error('Choose a Bitcoin QR with a single Lightning invoice.');
    value = invoices[0];
  }
  if (/^ln(?:bc|tb|sb)[0-9a-z]+$/i.test(value)) {
    const problem = invoiceError(value);
    if (problem) throw new Error(problem);
    const sats = invoiceMsats(value) / 1000;
    if (!sats) throw new Error('This invoice has no amount. Ask for one with an amount.');
    const invoice = value.toLowerCase();
    return { value: invoice, step: { name: 'confirm', invoice, sats, label: 'Lightning invoice' } };
  }
  if (bitcoin) throw new Error('The Lightning option must contain a Lightning invoice.');
  const address = ADDRESS.test(value) ? value : undefined;
  const lud06 = /^lnurl1/i.test(value) && bech32.decodeUnsafe(value, false)?.prefix === 'lnurl' ? value : undefined;
  const lnurl = lnurlOf({ lud16: address, lud06 });
  if (!lnurl) throw new Error('Use a Lightning invoice, Lightning address or LNURL-pay code.');
  return { value, step: { name: 'amount', lnurl, label: address ?? new URL(lnurl).hostname } };
}

function ScanPaymentButton({ onResult }: { onResult: (value: string) => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  // A same-URL history entry lets the device Back button return to the draft.
  const [openedFrom, setOpenedFrom] = useState<string>();
  const scanning = openedFrom !== undefined && location.state?.walletScanFrom === openedFrom;
  const toggle = (open: boolean) => {
    if (open) {
      setOpenedFrom(location.key);
      void navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, {
        state: { ...location.state, walletScanFrom: location.key },
      });
    } else if (scanning) {
      setOpenedFrom(undefined);
      void navigate(-1);
    }
  };

  const onText = (text: string) => {
    try {
      const { value } = paymentRequest(text);
      onResult(value);
      toggle(false);
    } catch (reason) {
      return reason instanceof Error ? reason.message : 'Could not read that payment request.';
    }
  };

  return (
    <Dialog open={scanning} onOpenChange={toggle}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="h-11 rounded-full"><ScanLine /> Scan QR</Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false} className="flex h-[min(40rem,calc(100dvh-1rem))] flex-col gap-0 overflow-y-auto p-0 sm:max-w-md">
        <DialogHeader className="shrink-0 px-4 pt-4 pb-3 text-left">
          <div className="flex items-center gap-2">
            <DialogClose asChild>
              <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label="Back to Send"><ArrowLeft /></Button>
            </DialogClose>
            <DialogTitle>Scan a payment</DialogTitle>
          </div>
          <DialogDescription>
            Use your camera or a photo of a Lightning invoice, address or LNURL-pay code. Bitcoin QRs need a Lightning invoice.
          </DialogDescription>
        </DialogHeader>
        {scanning && <QrScanner onText={onText} />}
      </DialogContent>
    </Dialog>
  );
}

/** Pay a Lightning invoice, a Lightning address or an LNURL. */
export function SendDialog({ open, onOpenChange, backend }: { open: boolean; onOpenChange: (open: boolean) => void; backend: WalletBackend }) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState('');
  const [amount, setAmount] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<SendStep>({ name: 'input' });
  const opener = useRef<HTMLElement | null>(null);
  const title = useRef<HTMLHeadingElement>(null);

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
    try {
      setStep(paymentRequest(input).step);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not read that payment request.');
    }
  };

  const getInvoice = async (lnurl: string, label: string) => {
    const sats = Math.floor(Number(amount));
    if (!(sats > 0)) return;
    setBusy(true);
    setError(undefined);
    try {
      const pay = await fetchLnurlPay(lnurl, AbortSignal.timeout(10_000));
      const invoice = await fetchZapInvoice(pay, undefined, sats * 1000, comment.trim() || undefined);
      const problem = invoiceError(invoice);
      if (problem) throw new Error(problem);
      setStep({ name: 'confirm', invoice, sats, label });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not get an invoice.');
    } finally {
      setBusy(false);
    }
  };

  const pay = async (invoice: string, sats: number, label: string) => {
    const problem = invoiceError(invoice);
    if (problem) {
      setError(problem);
      setStep({ name: 'input' });
      return;
    }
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
      <DialogContent
        className="sm:max-w-md"
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          if (window.matchMedia('(pointer: coarse)').matches) {
            event.preventDefault();
            title.current?.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          if (opener.current?.isConnected) {
            event.preventDefault();
            opener.current.focus({ preventScroll: true });
          }
        }}
      >
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1}>Send</DialogTitle>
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
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex flex-wrap gap-2">
              {/* Touch events from the portaled scanner reach this sheet too. Only the scanner should handle its swipe. */}
              {open && (
                <div onTouchStart={(event) => event.stopPropagation()}>
                  <ScanPaymentButton onResult={(value) => {
                    setInput(value);
                    setError(undefined);
                  }} />
                </div>
              )}
              <Button variant="outline" className="h-11 rounded-full" onClick={() => void readClipboard().then((text) => text && setInput(text))}>
                <ClipboardPaste /> Paste
              </Button>
              <Button className="h-11 flex-1 rounded-full font-bold" disabled={!input.trim()} onClick={next}>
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
