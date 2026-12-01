import { bech32 } from '@scure/base';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ClipboardPaste, Copy, Loader2, ScanLine } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { QrScanner } from '@/components/QrScanner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/useToast';
import { useWallet } from '@/hooks/useWallet';
import { invoiceExpiresAt, invoiceMsats, readHistoryInvoice } from '@/lib/wallet/bolt11';
import { NwcMetadataRejectedError } from '@/lib/wallet/nwc';
import { alreadyPaid, noteFeedback, payInvoiceWithNote } from '@/lib/wallet/paymentNotes';
import type { WalletBackend } from '@/lib/wallet/types';
import { fetchLnurlPay, fetchZapInvoice, lnurlOf, requireLocalSparkRoute } from '@/lib/zap';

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
        <DialogBody>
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
        </DialogBody>
        <DialogFooter className="flex-row">
          <Button variant="outline" className="rounded-full" onClick={() => void readClipboard().then((text) => text && setUri(text))}>
            <ClipboardPaste /> Paste
          </Button>
          <Button className="flex-1 rounded-full font-bold" disabled={!uri.trim() || busy} onClick={() => void connect()}>
            {busy && <Loader2 className="animate-spin" />} Connect
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type SendStep =
  | { name: 'input' }
  | { name: 'amount'; lnurl: string; label: string }
  | { name: 'confirm'; invoice: string; sats: number; label: string; lnurlNote?: { text: string; shared: boolean }; omitWalletMetadata?: boolean }
  | { name: 'paying'; sats: number }
  | { name: 'done'; sats: number; feeSats?: number; pending?: boolean; feedback?: string; sharingFeedback?: string };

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
    return { value: invoice, step: { name: 'confirm', invoice, sats, label: 'Payment request' } };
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
      <DialogContent flush showCloseButton={false} className="flex h-[min(40rem,calc(100dvh-1rem))] flex-col gap-0 overflow-hidden sm:max-w-md">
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
type SendDialogProps = { open: boolean; onOpenChange: (open: boolean) => void; backend: WalletBackend };

export function SendDialog(props: SendDialogProps) {
  return props.open ? <OpenSendDialog {...props} /> : null;
}

function OpenSendDialog({ open, onOpenChange, backend }: SendDialogProps) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState('');
  const [amount, setAmount] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<SendStep>({ name: 'input' });
  const opener = useRef<HTMLElement | null>(null);
  const title = useRef<HTMLHeadingElement>(null);

  const active = useRef<AbortController | null>(null);
  const [openingWallet] = useState(backend);
  useLayoutEffect(() => {
    if (backend !== openingWallet) onOpenChange(false);
  }, [backend, openingWallet, onOpenChange]);
  useLayoutEffect(() => () => active.current?.abort(), [backend]);

  const close = (value: boolean) => {
    if (!active.current) onOpenChange(value);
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
    if (!(sats > 0) || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
      const pay = await fetchLnurlPay(lnurl, signal);
      const text = comment.trim();
      const invoice = await fetchZapInvoice(pay, undefined, sats * 1000, text, signal);
      if (controller.signal.aborted) return;
      if (backend.kind === 'spark') requireLocalSparkRoute(lnurl, invoice);
      const problem = invoiceError(invoice);
      if (problem) throw new Error(problem);
      setStep({ name: 'confirm', invoice, sats, label, lnurlNote: { text, shared: pay.commentAllowed > 0 } });
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : 'Could not get an invoice.');
    } finally {
      active.current = null;
      setBusy(false);
    }
  };

  const pay = async (confirmation: Extract<SendStep, { name: 'confirm' }>) => {
    if (active.current) return;
    const { invoice, sats, lnurlNote } = confirmation;
    const problem = invoiceError(invoice);
    if (problem) {
      setError(problem);
      setComment('');
      setStep({ name: 'input' });
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setStep({ name: 'paying', sats });
    setError(undefined);
    try {
      const note = lnurlNote?.shared && lnurlNote.text ? { comment: lnurlNote.text } : lnurlNote?.text ?? comment.trim();
      const result = await payInvoiceWithNote(backend, invoice, note, confirmation.omitWalletMetadata);
      if (controller.signal.aborted) return;
      setStep({ name: 'done', sats, feeSats: result.feeSats, pending: result.pending, feedback: noteFeedback(result.noteStatus), sharingFeedback: result.sharingFeedback });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : 'The payment failed.');
      if (alreadyPaid(reason)) {
        setInput('');
        setComment('');
        setStep({ name: 'input' });
      } else if (reason instanceof NwcMetadataRejectedError) setStep({ ...confirmation, omitWalletMetadata: true });
      else setStep(confirmation);
    } finally {
      active.current = null;
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!busy && step.name !== 'paying'}
        onTouchStartCapture={event => { if (active.current) event.stopPropagation(); }}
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
          <>
            <DialogBody className="space-y-3">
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
            </DialogBody>
            <DialogFooter className="flex-row flex-wrap">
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
            </DialogFooter>
          </>
        )}

        {step.name === 'amount' && (
          <>
            <DialogBody className="space-y-3">
              <p className="truncate text-sm text-muted-foreground">
                To <span className="font-semibold text-foreground">{step.label}</span>
              </p>
              <Input
                // Opened on purpose to type an amount.
                autoFocus
                inputMode="numeric"
                placeholder="Amount in sats"
                aria-label="Amount in sats"
                disabled={busy}
                value={amount}
                onChange={(event) => setAmount(event.target.value.replace(/\D/g, '').slice(0, 9))}
                className="h-12 text-lg"
              />
              <Input disabled={busy} placeholder="Note (optional)" aria-label="Note" aria-describedby="send-comment-help" maxLength={140} value={comment} onChange={(event) => setComment(event.target.value)} dir="auto" />
              <p id="send-comment-help" className="text-xs text-muted-foreground">Continuing shares your note with the recipient’s wallet if it accepts comments.</p>
              {error && <p className="text-sm text-destructive">{error}</p>}
            </DialogBody>
            <DialogFooter>
              <Button className="h-11 w-full rounded-full font-bold" disabled={!(Number(amount) > 0) || busy} onClick={() => void getInvoice(step.lnurl, step.label)}>
                {busy && <Loader2 className="animate-spin" />} Continue
              </Button>
            </DialogFooter>
          </>
        )}

        {(step.name === 'confirm' || step.name === 'paying') && (
          <>
            <DialogBody className="space-y-4 text-center">
              <p className="font-display text-4xl font-extrabold tabular-nums">
                {step.sats.toLocaleString()} <span className="text-lg font-bold text-muted-foreground">sats</span>
              </p>
              {step.name === 'confirm' && <p className="truncate text-sm text-muted-foreground">To {step.label}</p>}
              {step.name === 'confirm' && (step.lnurlNote ? step.lnurlNote.text && (
                <div className="space-y-1">
                  <p dir="auto" className="break-words text-sm">{step.lnurlNote.text}</p>
                  <p className="text-xs text-muted-foreground">{step.lnurlNote.shared
                    ? 'Comment sent to the recipient’s wallet.'
                    : 'This recipient doesn’t accept comments. Your note will be saved on this device when you pay.'}
                    {step.lnurlNote.shared && !step.omitWalletMetadata && ' Your wallet may also keep it for apps with access to your payment history.'}</p>
                </div>
              ) : (
                <div className="space-y-1 text-left">
                  <Input placeholder="Private history note (optional)" aria-label="Private history note" aria-describedby="send-private-help"
                    maxLength={140} value={comment} onChange={event => setComment(event.target.value)} dir="auto" />
                  <p id="send-private-help" className="text-xs text-muted-foreground">Stays in your wallet history on this device.</p>
                </div>
              ))}
              {step.name === 'confirm' && backend.estimateFee && <FeeLine backend={backend} invoice={step.invoice} />}
              {error && <p className="text-sm text-destructive">{error}</p>}
            </DialogBody>
            <DialogFooter>
              <Button
                className="h-12 w-full rounded-full text-base font-bold"
                disabled={step.name === 'paying'}
                onClick={() => step.name === 'confirm' && void pay(step)}
              >
                {step.name === 'paying' && <Loader2 className="animate-spin" />}
                {step.name === 'paying' ? 'Paying…' : step.omitWalletMetadata ? 'Pay without wallet metadata' : 'Pay'}
              </Button>
            </DialogFooter>
          </>
        )}

        {step.name === 'done' && (
          <>
            <DialogBody className="flex flex-col items-center gap-3 py-4 text-center">
              <span className="flex size-14 items-center justify-center rounded-full bg-emerald-500 text-white">
                <Check className="size-7" />
              </span>
              <p className="font-display text-xl font-bold">
                {step.pending ? 'Sending' : 'Sent'} {step.sats.toLocaleString()} sats
              </p>
              {step.pending && <p className="text-sm text-muted-foreground">Check wallet history for confirmation before sending again.</p>}
              {step.feedback && <p className="text-sm text-muted-foreground">{step.feedback}</p>}
              {step.sharingFeedback && <p className="text-sm text-muted-foreground">{step.sharingFeedback}</p>}
              {step.feeSats !== undefined && <p className="text-sm text-muted-foreground">Fee: {step.feeSats.toLocaleString()} sats</p>}
            </DialogBody>
            <DialogFooter className="justify-center sm:justify-center">
              <Button variant="outline" className="rounded-full" onClick={() => close(false)}>
                Done
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The fee the wallet expects, shown before paying. */
function FeeLine({ backend, invoice }: { backend: WalletBackend; invoice: string }) {
  const fee = useQuery({
    queryKey: ['wallet', 'fee', backend.kind, invoice],
    queryFn: () => backend.estimateFee?.(invoice) ?? Promise.resolve(0),
    staleTime: 30_000,
    retry: false,
  });
  if (fee.isLoading) return <p className="text-sm text-muted-foreground">Checking the fee…</p>;
  if (fee.isError) return <p className="text-sm text-destructive">{fee.error instanceof Error ? fee.error.message : "This invoice can't be paid."}</p>;
  if (backend.kind === 'spark' && fee.data === 0 && readHistoryInvoice(invoice)?.sparkInvoice?.startsWith('spark1')) {
    return <p className="text-sm text-muted-foreground">Spark to Spark · No fee</p>;
  }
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
        const terms = backend.kind === 'spark' ? readHistoryInvoice(invoice.value) : undefined;
        if (txs.some((tx) => tx.direction === 'incoming' && tx.status === 'completed' && tx.amountSats === invoice.sats &&
          (terms ? tx.paymentHash === terms.paymentHash || (!!terms.sparkInvoice && tx.sparkInvoice === terms.sparkInvoice) : tx.createdAt >= invoice.since))) {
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
          <DialogDescription className="sr-only">{backend.kind === 'spark' ? 'Receive sats with Spark or Lightning.' : 'Create a Lightning invoice.'}</DialogDescription>
        </DialogHeader>

        {!invoice && (
          <>
            <DialogBody className="space-y-3">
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
            </DialogBody>
            <DialogFooter>
              <Button className="h-11 w-full rounded-full font-bold" disabled={!(Number(amount) > 0) || busy} onClick={() => void create()}>
                {busy && <Loader2 className="animate-spin" />} Create invoice
              </Button>
            </DialogFooter>
          </>
        )}

        {invoice && !paid && (
          <>
            <DialogBody className="flex flex-col items-center gap-4">
              <QRCodeCanvas value={`lightning:${invoice.value}`} size={220} className="rounded-xl bg-white p-2" />
              <p className="font-display text-2xl font-extrabold tabular-nums">{invoice.sats.toLocaleString()} sats</p>
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Waiting for payment
              </p>
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" className="w-full rounded-full" onClick={() => void copy(invoice.value, toast, 'Invoice copied')}>
                <Copy /> Copy invoice
              </Button>
            </DialogFooter>
          </>
        )}

        {paid && invoice && (
          <>
            <DialogBody className="flex flex-col items-center gap-3 py-4 text-center">
              <span className="flex size-14 items-center justify-center rounded-full bg-emerald-500 text-white">
                <Check className="size-7" />
              </span>
              <p className="font-display text-xl font-bold">Received {invoice.sats.toLocaleString()} sats</p>
            </DialogBody>
            <DialogFooter className="justify-center sm:justify-center">
              <Button variant="outline" className="rounded-full" onClick={() => close(false)}>
                Done
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
