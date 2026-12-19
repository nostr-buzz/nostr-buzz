import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { bech32 } from '@scure/base';
import { ArrowLeft, Check, Clock, ClipboardPaste, Copy, Loader2, ScanLine, Share2 } from 'lucide-react';
import { type ReactElement, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { ZapDialog } from '@/components/social/ZapDialog';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { isSupportLnurl, SUPPORT_ADDRESS, SUPPORT_RECIPIENT } from '@/lib/social/supporters';
import { QrScanner } from '@/components/QrScanner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { SatsInput } from '@/components/wallet/SatsInput';
import { SendRecipients } from '@/components/wallet/SendRecipients';
import { useBitcoinPrice } from '@/hooks/useBitcoinPrice';
import { approxFiat, satsToFiat } from '@/lib/wallet/usd';
import { WEBSITE_URL } from '@/lib/desktop';
import { wholeSats } from '@/lib/wallet/amount';
import { Input } from '@/components/ui/input';
import { estimatePaymentFee } from '@/lib/wallet/fees';
import { PaymentEstimate } from '@/components/wallet/PaymentEstimate';
import { PaymentQRCode } from '@/components/wallet/PaymentQRCode';
import { SupportInvoiceForm } from '@/components/wallet/SupportInvoiceForm';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/useToast';
import { useInvoiceExpired, useWalletInvoiceStatus } from '@/hooks/useWalletInvoiceStatus';
import { useWallet } from '@/hooks/useWallet';
import { decodeMainnetInvoice } from '@/lib/wallet/bolt11';
import { NwcMetadataRejectedError } from '@/lib/wallet/nwc';
import { alreadyPaid, noteFeedback, payInvoiceWithNote, walletActivityScope } from '@/lib/wallet/paymentNotes';
import type { WalletScan } from '@/lib/qr';
import { invoiceError, paymentRequest, type PaymentRequest } from '@/lib/wallet/paymentRequest';
import type { WalletBackend, WalletTx } from '@/lib/wallet/types';
import { fetchLnurlPay, fetchZapInvoice, requireLocalSparkRoute } from '@/lib/zap';

import { locale, t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';
async function readClipboard(): Promise<string> {
  try {
    return (await navigator.clipboard.readText()).trim();
  } catch {
    return '';
  }
}

async function copy(value: string, toast: ReturnType<typeof useToast>['toast'], label = t('Copied')) {
  try {
    await navigator.clipboard.writeText(value);
    toast({ title: label });
  } catch {
    toast({ title: t('Could not copy'), variant: 'destructive' });
  }
}

const transactionDate = new Intl.DateTimeFormat(locale(), { dateStyle: 'full', timeStyle: 'long' });

export function TransactionDetails({ tx, walletKind, message, source, children }: {
  tx: WalletTx; walletKind: WalletBackend['kind']; message?: string; source?: string; children: ReactElement;
}) {
  const { toast } = useToast();
  const date = new Date(tx.createdAt * 1000);
  const status = { pending: t('Pending'), completed: t('Completed'), failed: t('Failed') }[tx.status];
  const references = [
    ...(walletKind === 'spark' && tx.id ? [{ label: t('Transaction ID'), value: tx.id }] : []),
    ...(tx.paymentHash ? [{ label: t('Payment hash'), value: tx.paymentHash }] : []),
  ];
  return <Dialog>
    <DialogTrigger asChild>{children}</DialogTrigger>
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{t('Transaction details')}</DialogTitle>
        <DialogDescription>{tx.direction === 'incoming' ? t('Incoming') : t('Outgoing')}</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <p className="font-display text-3xl font-bold tabular-nums">{tf('{n} sats', { n: tx.amountSats.toLocaleString(locale()) })}</p>
        <dl className="space-y-3 text-sm">
          <div><dt className="text-muted-foreground">{t('Status')}</dt><dd>{status}</dd></div>
          {Number.isFinite(date.getTime()) && <div><dt className="text-muted-foreground">{t('Exact date and time')}</dt><dd><time dateTime={date.toISOString()}>{transactionDate.format(date)}</time></dd></div>}
          {tx.feeSats !== undefined && <div><dt className="text-muted-foreground">{t('Fee')}</dt><dd>{tf('{n} sats', { n: tx.feeSats.toLocaleString(locale()) })}</dd></div>}
          {tx.description && tx.description !== message && <div><dt className="text-muted-foreground">{t('Description')}</dt><dd dir="auto" className="wrap-anywhere">{tx.description}</dd></div>}
          {message && <div><dt className="text-muted-foreground">{t('Note')}</dt><dd dir="auto" className="whitespace-pre-wrap wrap-anywhere">{message}</dd></div>}
          {source && <div><dt className="text-muted-foreground">{t('Zap')}</dt><dd><Link className="underline" to={source}>{t('Open original post')}</Link></dd></div>}
          {references.map(({ label, value }) => <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="flex items-center gap-2">
              <code dir="ltr" className="min-w-0 flex-1 select-all break-all text-start text-xs">{value}</code>
              <Button variant="ghost" size="icon" aria-label={`${t('Copy')} · ${label}`} onClick={() => void copy(value, toast)}><Copy /></Button>
            </dd>
          </div>)}
        </dl>
      </DialogBody>
      <DialogFooter><DialogClose asChild><Button variant="outline">{t('Close')}</Button></DialogClose></DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Paste a Nostr Wallet Connect string from Alby Hub, Primal, Coinos and others. */
export function ConnectNwcDialog({ onOpenChange, scanned }: {
  onOpenChange: (open: boolean) => void;
  scanned?: Extract<WalletScan, { type: 'connect' }>;
}) {
  const { connectNwc } = useWallet();
  const { toast } = useToast();
  const [uri, setUri] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const pairing = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pairing.current?.abort(), []);
  const changeOpen = (open: boolean) => {
    if (!open) pairing.current?.abort();
    onOpenChange(open);
  };

  const connect = async () => {
    if (pairing.current) return;
    const controller = new AbortController();
    pairing.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      await connectNwc(scanned?.uri ?? uri, controller.signal);
      if (controller.signal.aborted) return;
      toast({ title: t('Wallet connected') });
      setUri('');
      onOpenChange(false);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : t('Could not connect.'));
    } finally {
      pairing.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={changeOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Connect a wallet')}</DialogTitle>
          <DialogDescription>
            {scanned ? t('Connect the wallet from the QR code you scanned?') : t('In your wallet, create a Nostr Wallet Connect (NWC) connection and paste it here. It is stored encrypted on this device.')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="space-y-2">
            {scanned ? (
              <div className="rounded-xl bg-muted p-3">
                <p className="text-xs text-muted-foreground">{t('Wallet relay')}</p>
                <p dir="ltr" className="font-medium wrap-anywhere">{scanned.relayHost}</p>
              </div>
            ) : (
              <Textarea
                value={uri}
                onChange={(event) => setUri(event.target.value)}
                rows={4}
                dir="ltr"
                spellCheck={false}
                placeholder={t('nostr+walletconnect://…')}
                aria-label={t('Connection string')}
                aria-invalid={!!error}
                className="font-mono text-xs"
              />
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <p className="text-xs text-muted-foreground">
              {t('Works with {alby}, Primal, Coinos, Rizful and other NWC wallets. Set a spending limit there for extra safety.').split('{alby}')[0]}
              <a href="https://albyhub.com" target="_blank" rel="noopener noreferrer" className="underline">
                {t('Alby Hub')}
              </a>
              {t('Works with {alby}, Primal, Coinos, Rizful and other NWC wallets. Set a spending limit there for extra safety.').split('{alby}')[1]}
            </p>
          </div>
        </DialogBody>
        <DialogFooter className="flex-row">
          {scanned || busy ? (
            <Button variant="outline" className="rounded-full" onClick={() => changeOpen(false)}>{t('Cancel')}</Button>
          ) : (
            <Button variant="outline" className="rounded-full" onClick={() => void readClipboard().then((text) => text && setUri(text))}>
              <ClipboardPaste /> {t('Paste')}
            </Button>
          )}
          <Button className="flex-1 rounded-full font-bold" disabled={!(scanned?.uri ?? uri).trim() || busy} onClick={() => void connect()}>
            {busy && <Loader2 className="motion-safe:animate-spin" />} {t('Connect')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One-tap amounts on the amount step. */
const AMOUNT_PRESETS = [1000, 5000, 10_000, 21_000];

/**
 * What a Lightning address looks like in a QR code: its LNURL-pay link (LUD-16 to LUD-06),
 * which wallets read more widely than the bare address.
 */
function addressQr(address: string): string {
  const match = /^([a-z0-9._+-]+)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.exec(address.trim());
  if (!match) return address;
  const url = `https://${match[2].toLowerCase()}/.well-known/lnurlp/${match[1].toLowerCase()}`;
  return bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode(url)), false);
}

type SendStep =
  | { name: 'input' }
  | Extract<PaymentRequest['step'], { name: 'amount' }>
  | (Extract<PaymentRequest['step'], { name: 'confirm' }> & { lnurlNote?: { text: string; shared: boolean; public?: boolean }; omitWalletMetadata?: boolean })
  | { name: 'paying'; sats: number }
  | { name: 'done'; sats: number; feeSats?: number; pending?: boolean; invoice?: string; feedback?: string; sharingFeedback?: string };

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
      return reason instanceof Error ? reason.message : t('Could not read that payment request.');
    }
  };

  return (
    <Dialog open={scanning} onOpenChange={toggle}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="h-11 rounded-full"><ScanLine />{' '}{t('Scan QR')}</Button>
      </DialogTrigger>
      <DialogContent flush showCloseButton={false} className="flex h-[min(40rem,calc(100dvh-1rem))] flex-col gap-0 overflow-hidden sm:max-w-md">
        <DialogHeader className="shrink-0 px-4 pt-4 pb-3 text-start">
          <div className="flex items-center gap-2">
            <DialogClose asChild>
              <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label={t('Back to Send')}><ArrowLeft /></Button>
            </DialogClose>
            <DialogTitle>{t('Scan a payment')}</DialogTitle>
          </div>
          <DialogDescription className="[@media(max-height:32rem)]:sr-only">
            {t('Use your camera or a photo of a Lightning invoice, address or LNURL-pay code. Bitcoin QRs need a Lightning invoice.')}
          </DialogDescription>
        </DialogHeader>
        {scanning && <QrScanner onText={onText} />}
      </DialogContent>
    </Dialog>
  );
}

/** Pay a Lightning invoice, a Lightning address or an LNURL. */
type SendDialogProps = {
  open: boolean; onOpenChange: (open: boolean) => void; backend: WalletBackend; scanned?: PaymentRequest;
  /** Called once the payment is confirmed (not while it may still be on its way). */
  onPaid?: (sats: number) => void;
};

export function SendDialog(props: SendDialogProps) {
  return props.open ? <OpenSendDialog {...props} /> : null;
}

function OpenSendDialog({ open, onOpenChange, backend, scanned, onPaid }: SendDialogProps) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState(scanned?.value ?? '');
  const [amount, setAmount] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState(() => scanned?.step.name === 'confirm' ? invoiceError(scanned.step.invoice) : undefined);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<SendStep>(() => !error && scanned ? scanned.step : { name: 'input' });
  const { user } = useCurrentUser();
  const supporterPayment = step.name === 'amount' && isSupportLnurl(step.lnurl);
  const [plainPayment, setPlainPayment] = useState(false);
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

  const next = (value = input) => {
    setError(undefined);
    try {
      setStep(paymentRequest(value).step);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Could not read that payment request.'));
    }
  };

  const getInvoice = async (lnurl: string, label: string) => {
    const sats = wholeSats(amount);
    if (!(sats > 0) || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const { signal } = controller;
      const pay = await fetchLnurlPay(lnurl, AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
      const text = comment.trim();
      const invoice = await fetchZapInvoice(pay, undefined, sats * 1000, pay.commentAllowed ? text : undefined, signal);
      if (controller.signal.aborted) return;
      if (backend.kind === 'spark') requireLocalSparkRoute(lnurl, invoice);
      const problem = invoiceError(invoice);
      if (problem) throw new Error(problem);
      setStep({ name: 'confirm', invoice, sats, label, lnurlNote: { text, shared: pay.commentAllowed > 0 } });
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : t('Could not get an invoice.'));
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
      const result = await payInvoiceWithNote(backend, invoice, note, confirmation.omitWalletMetadata, { beforePay: () => controller.signal.throwIfAborted() });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      if (controller.signal.aborted) return;
      setStep({ name: 'done', sats, feeSats: result.feeSats, pending: result.pending, invoice, feedback: noteFeedback(result.noteStatus), sharingFeedback: result.sharingFeedback });
      if (!result.pending) onPaid?.(sats);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : t('The payment failed.'));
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

  const reviewInvoice = step.name === 'confirm' ? step.invoice : undefined;
  const paymentExpired = useInvoiceExpired(reviewInvoice);
  const fee = useQuery({
    queryKey: ['wallet', 'fee', walletActivityScope(backend), reviewInvoice],
    queryFn: reviewInvoice && !paymentExpired ? async () => (await estimatePaymentFee(backend, reviewInvoice)) ?? null : skipToken,
    staleTime: 30_000, networkMode: 'always', retry: false,
  });
  const price = useBitcoinPrice();
  // The same answer the wallet page shows, so the amount step can say what is there to send.
  const balance = useQuery({
    queryKey: ['wallet', 'balance', backend.kind], queryFn: () => backend.getBalance(), staleTime: 30_000, retry: false,
  });
  const fiat = (sats: number) => {
    const value = satsToFiat(sats, price.data);
    return value === undefined || !price.data ? undefined : approxFiat(value, price.data.currency);
  };
  const typedSats = wholeSats(amount);
  useWalletInvoiceStatus(backend, step.name === 'done' && step.pending ? step.invoice : undefined, 'outgoing', status => {
    if (step.name !== 'done' || !step.pending || backend !== openingWallet) return;
    if (status === 'completed') {
      setStep({ ...step, pending: false });
      onPaid?.(step.sats);
    }
    else {
      setStep({ name: 'input' });
      setError(t('The payment failed.'));
    }
    void queryClient.invalidateQueries({ queryKey: ['wallet'] });
  });

  if (supporterPayment && user && !plainPayment) {
    return <ZapDialog pubkey={SUPPORT_RECIPIENT} publicLightningAddress={SUPPORT_ADDRESS}
      initialSats={wholeSats(amount, Number.MAX_SAFE_INTEGER) || undefined} open={open} onOpenChange={close}
      onChoosePlainPayment={sats => { setAmount(sats > 0 ? String(sats) : ''); setPlainPayment(true); }} />;
  }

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
          <DialogTitle ref={title} tabIndex={-1}>{t('Send')}</DialogTitle>
          <DialogDescription className="sr-only">{t('Pay a Lightning invoice or address.')}</DialogDescription>
        </DialogHeader>

        {step.name === 'input' && (
          <>
            <DialogBody className="space-y-3">
              <Input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && input.trim()) next();
                }}
                dir="auto"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder={t('Name, address or invoice')}
                aria-label={t('Invoice or Lightning address')}
                aria-invalid={!!error}
                className="h-12 rounded-full px-4"
              />
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <SendRecipients term={input} onPick={(address) => {
                setInput(address);
                next(address);
              }} />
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
                <ClipboardPaste /> {t('Paste')}
              </Button>
              <Button className="h-11 flex-1 rounded-full font-bold" disabled={!input.trim()} onClick={() => next()}>
                {t('Next')}
              </Button>
            </DialogFooter>
          </>
        )}

        {step.name === 'amount' && supporterPayment && (
          <SupportInvoiceForm key={step.lnurl} lnurl={step.lnurl} initialAmount={amount}
            onChooseZap={user && (value => { setAmount(value); setPlainPayment(false); })}
            onInvoice={({ invoice, sats, comment: shared }) => {
              if (backend.kind === 'spark') requireLocalSparkRoute(step.lnurl, invoice);
              setComment('');
              setError(undefined);
              setStep({ name: 'confirm', invoice, sats, label: SUPPORT_ADDRESS,
                lnurlNote: shared && { ...shared, shared: true } });
            }} />
        )}

        {step.name === 'amount' && !supporterPayment && (
          <>
            <DialogBody className="space-y-3">
              <p className="truncate text-sm text-muted-foreground">
                {t('To {name}').split('{name}')[0]}<span className="font-semibold text-foreground">{step.label}</span>{t('To {name}').split('{name}')[1]}
              </p>
              <SatsInput
                // Opened on purpose to type an amount.
                autoFocus
                inputMode="numeric"
                placeholder={t('Amount in sats')}
                aria-label={t('Amount in sats')}
                disabled={busy}
                value={amount}
                onValueChange={setAmount}
                className="h-16 rounded-2xl text-center font-display text-3xl font-extrabold tabular-nums md:text-3xl"
              />
              <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-3 text-sm text-muted-foreground tabular-nums">
                <span>{typedSats > 0 ? fiat(typedSats) : ''}</span>
                {balance.data !== undefined && (
                  <span className={cn(typedSats > balance.data && 'font-semibold text-destructive')}>
                    {tf('Available: {n} sats', { n: balance.data.toLocaleString(locale()) })}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label={t('Amount in sats')}>
                {AMOUNT_PRESETS.map(sats => (
                  <Button key={sats} type="button" variant={typedSats === sats ? 'default' : 'outline'} disabled={busy}
                    className="h-11 flex-1 rounded-full px-3 font-semibold tabular-nums" onClick={() => setAmount(String(sats))}>
                    {sats.toLocaleString(locale())}
                  </Button>
                ))}
              </div>
              <Input disabled={busy} placeholder={t('Note (optional)')} aria-label={t('Note')} aria-describedby="send-comment-help" maxLength={140} value={comment} onChange={(event) => setComment(event.target.value)} dir="auto" />
              <p id="send-comment-help" className="text-xs text-muted-foreground">{t('Continuing shares your note with the recipient’s wallet if it accepts comments.')}</p>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </DialogBody>
            <DialogFooter>
              <Button className="h-11 w-full rounded-full font-bold" disabled={!(wholeSats(amount) > 0) || busy} onClick={() => void getInvoice(step.lnurl, step.label)}>
                {busy && <Loader2 className="motion-safe:animate-spin" />} {t('Continue')}
              </Button>
            </DialogFooter>
          </>
        )}

        {(step.name === 'confirm' || step.name === 'paying') && (
          <>
            <DialogBody className="space-y-4 text-center">
              <p className="font-display text-4xl font-extrabold tabular-nums">
                {step.sats.toLocaleString()} <span className="text-lg font-bold text-muted-foreground">{t('sats')}</span>
              </p>
              {fiat(step.sats) && <p className="-mt-3 text-sm text-muted-foreground tabular-nums">{fiat(step.sats)}</p>}
              {step.name === 'confirm' && <p className="truncate text-sm text-muted-foreground">{tf('To {name}', { name: step.label })}</p>}
              {step.name === 'confirm' && (step.lnurlNote ? step.lnurlNote.text && (
                <div className="space-y-1">
                  <p dir="auto" className="break-words text-sm">{step.lnurlNote.text}</p>
                  <p className="text-xs text-muted-foreground">{step.lnurlNote.public ? t('Your comment may appear publicly on the supporters list after payment.') : step.lnurlNote.shared
                    ? t('Comment sent to the recipient’s wallet.')
                    : t('This recipient doesn’t accept comments. Your note will be saved on this device when you pay.')}
                    {step.lnurlNote.shared && !step.omitWalletMetadata && t(' Your wallet may also keep it for apps with access to your payment history.')}</p>
                </div>
              ) : (
                <div className="space-y-1 text-start">
                  <Input placeholder={t('Private history note (optional)')} aria-label={t('Private history note')} aria-describedby="send-private-help"
                    maxLength={140} value={comment} onChange={event => setComment(event.target.value)} dir="auto" />
                  <p id="send-private-help" className="text-xs text-muted-foreground">{t('Stays in your wallet history on this device.')}</p>
                </div>
              ))}
              {paymentExpired && <p role="alert" className="text-sm text-destructive">{t('Invoice expired')}</p>}
              {step.name === 'confirm' && !paymentExpired && (fee.isPending
                ? <p role="status" className="text-sm text-muted-foreground">{t('Checking the fee…')}</p>
                : <PaymentEstimate sats={step.sats} fee={fee.data ?? undefined} />)}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </DialogBody>
            <DialogFooter>
              <Button
                className="h-12 w-full rounded-full text-base font-bold"
                disabled={step.name === 'paying' || paymentExpired || fee.isPending}
                onClick={() => step.name === 'confirm' && void pay(step)}
              >
                {step.name === 'paying' && <Loader2 className="motion-safe:animate-spin" />}
                {step.name === 'paying' ? t('Paying…') : step.omitWalletMetadata ? t('Pay without wallet metadata') : t('Pay')}
              </Button>
            </DialogFooter>
          </>
        )}

        {step.name === 'done' && (
          <>
            <DialogBody className="flex flex-col items-center gap-3 py-4 text-center">
              {step.pending
                ? <span className="flex size-14 items-center justify-center rounded-full bg-muted"><Clock aria-hidden="true" className="size-7" /></span>
                : <span className="flex size-14 items-center justify-center rounded-full bg-emerald-500 text-white"><Check aria-hidden="true" className="size-7" /></span>}
              <p role="status" className="font-display text-xl font-bold">
                {step.pending
                  ? tf('Sending {sats} sats', { sats: step.sats.toLocaleString() })
                  : tf('Sent {sats} sats', { sats: step.sats.toLocaleString() })}
              </p>
              {step.pending && <p className="text-sm text-muted-foreground">{t('Check wallet history for confirmation before sending again.')}</p>}
              {step.feedback && <p className="text-sm text-muted-foreground">{step.feedback}</p>}
              {step.sharingFeedback && <p className="text-sm text-muted-foreground">{step.sharingFeedback}</p>}
              {step.feeSats !== undefined && <p className="text-sm text-muted-foreground">{step.feeSats === 0 ? t('No fee') : tf('Fee: {sats} sats', { sats: step.feeSats.toLocaleString() })}</p>}
            </DialogBody>
            <DialogFooter className="justify-center sm:justify-center">
              <Button variant="outline" className="rounded-full" onClick={() => close(false)}>
                {t('Done')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Create an invoice to get paid, and notice when it is paid. */
type ReceiveProps = { open: boolean; onOpenChange: (open: boolean) => void; backend: WalletBackend };

export function ReceiveDialog(props: ReceiveProps) {
  return props.open ? <OpenReceiveDialog {...props} /> : null;
}

function OpenReceiveDialog({ open, onOpenChange, backend }: ReceiveProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [invoice, setInvoice] = useState<{ value: string; sats: number }>();
  const [paid, setPaid] = useState(false);
  // With a Lightning address the dialog opens on its QR code; an amount is asked for on request.
  const [withAmount, setWithAmount] = useState(!backend.lightningAddress);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const expired = useInvoiceExpired(invoice?.value);
  const active = useRef<AbortController | null>(null);
  const [openingWallet] = useState(backend);
  useLayoutEffect(() => {
    if (openingWallet !== backend) onOpenChange(false);
  }, [backend, openingWallet, onOpenChange]);
  useLayoutEffect(() => () => active.current?.abort(), [backend]);

  const copyLink = (destination: string) => {
    const origin = location.protocol === 'https:' ? location.origin : WEBSITE_URL;
    return copy(origin + '/pay#' + encodeURIComponent(destination), toast, t('Link copied'));
  };

  const create = async () => {
    const sats = wholeSats(amount);
    if (!sats || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const value = await backend.makeInvoice(sats, note.trim() || undefined);
      if (controller.signal.aborted) return;
      const terms = decodeMainnetInvoice(value);
      if (terms.msats !== sats * 1000) throw new Error(t('The invoice amount is wrong.'));
      if (terms.expiresAt <= Date.now() / 1000) throw new Error(t('Invoice expired'));
      setInvoice({ value: terms.invoice, sats });
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? t(reason.message) : t('Could not create an invoice.'));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      active.current = null;
    }
  };

  useWalletInvoiceStatus(backend, !paid ? invoice?.value : undefined, 'incoming', status => {
    if (openingWallet !== backend) return;
    if (status === 'completed') {
      setPaid(true);
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
    } else if (!expired) {
      setInvoice(undefined);
      setError(t('The payment failed.'));
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Receive')}</DialogTitle>
          <DialogDescription className="sr-only">{backend.kind === 'spark' ? t('Receive sats with Spark or Lightning.') : t('Create a Lightning invoice.')}</DialogDescription>
        </DialogHeader>

        {!invoice && !withAmount && backend.lightningAddress && (
          <>
            <DialogBody className="flex flex-col items-center gap-3">
              <PaymentQRCode invoice={addressQr(backend.lightningAddress)} />
              <div className="min-w-0 max-w-full text-center">
                <p className="text-xs text-muted-foreground">{t('Your Lightning address')}</p>
                <p dir="ltr" className="truncate font-semibold">{backend.lightningAddress}</p>
              </div>
              <div className="flex w-full gap-2">
                <Button variant="outline" className="h-11 flex-1 rounded-full" onClick={() => void copy(backend.lightningAddress ?? '', toast, t('Address copied'))}>
                  <Copy /> {t('Copy address')}
                </Button>
                {canShare ? (
                  <Button variant="outline" className="h-11 flex-1 rounded-full"
                    onClick={() => void navigator.share({ text: backend.lightningAddress }).catch(() => undefined)}>
                    <Share2 /> {t('Share')}
                  </Button>
                ) : (
                  <Button variant="outline" className="h-11 flex-1 rounded-full" onClick={() => void copyLink(backend.lightningAddress!)}>
                    {t('Copy link')}
                  </Button>
                )}
              </div>
            </DialogBody>
            <DialogFooter>
              <Button className="h-11 w-full rounded-full font-bold" onClick={() => setWithAmount(true)}>{t('Add amount')}</Button>
            </DialogFooter>
          </>
        )}

        {!invoice && withAmount && (
          <>
            <DialogBody className="space-y-3">
              {backend.lightningAddress && (
                <button
                  type="button"
                  onClick={() => void copy(backend.lightningAddress ?? '', toast, t('Address copied'))}
                  className="flex w-full items-center gap-3 rounded-xl border bg-muted/40 px-3 py-2.5 text-start hover:bg-accent"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-muted-foreground">{t('Your Lightning address')}</span>
                    <span className="block truncate font-semibold" dir="ltr">
                      {backend.lightningAddress}
                    </span>
                  </span>
                  <Copy className="size-4 shrink-0 text-muted-foreground" />
                </button>
              )}
              {backend.lightningAddress && !amount && !note && <Button variant="outline" className="w-full" onClick={() => void copyLink(backend.lightningAddress!)}>
                {t('Copy link for any amount')}
              </Button>}
              <SatsInput
                inputMode="numeric"
                placeholder={t('Amount in sats')}
                aria-label={t('Amount in sats')}
                disabled={busy}
                value={amount}
                onValueChange={setAmount}
                className="h-12 text-lg"
              />
              <Input disabled={busy} placeholder={t('Note (optional)')} aria-label={t('Note')} maxLength={140} value={note} onChange={(event) => setNote(event.target.value)} dir="auto" />
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </DialogBody>
            <DialogFooter>
              <Button className="h-11 w-full rounded-full font-bold" disabled={!(wholeSats(amount) > 0) || busy} onClick={() => void create()}>
                {busy && <Loader2 className="motion-safe:animate-spin" />} {t('Create invoice')}
              </Button>
            </DialogFooter>
          </>
        )}

        {invoice && !paid && expired && (
          <>
            <DialogBody className="flex flex-col items-center gap-2 py-4 text-center">
              <p className="font-display text-xl font-bold">{t('Invoice expired')}</p>
              <p className="text-sm text-muted-foreground tabular-nums">{tf('{sats} sats', { sats: invoice.sats.toLocaleString() })}</p>
            </DialogBody>
            <DialogFooter>
              <Button
                className="h-11 w-full rounded-full font-bold"
                onClick={() => setInvoice(undefined)}
              >
                {t('New invoice')}
              </Button>
            </DialogFooter>
          </>
        )}

        {invoice && !paid && !expired && (
          <>
            <DialogBody className="flex flex-col items-center gap-4">
              <PaymentQRCode invoice={invoice.value} />
              <p className="font-display text-2xl font-extrabold tabular-nums">{tf('{sats} sats', { sats: invoice.sats.toLocaleString() })}</p>
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 motion-safe:animate-spin" /> {t('Waiting for payment')}
              </p>
            </DialogBody>
            <DialogFooter>
              <Button onClick={() => void copyLink(invoice.value)}>{t('Copy payment link')}</Button>
              <Button variant="outline" className="w-full rounded-full" onClick={() => void copy(invoice.value, toast, t('Invoice copied'))}>
                <Copy /> {t('Copy invoice')}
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
              <p className="font-display text-xl font-bold">{t('Received')} {invoice.sats.toLocaleString()} {t('sats')}</p>
            </DialogBody>
            <DialogFooter className="justify-center sm:justify-center">
              <Button variant="outline" className="rounded-full" onClick={() => onOpenChange(false)}>
                {t('Done')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
