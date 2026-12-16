import { ArrowDownLeft, ArrowUpRight, Check, Copy, Hourglass, Loader2, Nut, Plus, RefreshCw, Trash2, Zap } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { RelativeTime } from '@/components/RelativeTime';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SatsInput } from '@/components/wallet/SatsInput';
import { wholeSats } from '@/lib/wallet/amount';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { BitcoinRate } from '@/components/wallet/BitcoinRate';
import { PaymentQRCode } from '@/components/wallet/PaymentQRCode';
import { useAuthor } from '@/hooks/useAuthor';
import { useBitcoinPrice } from '@/hooks/useBitcoinPrice';
import { useCashu, useCashuEngine, useSentTokens } from '@/hooks/useCashu';
import { useToast } from '@/hooks/useToast';
import { useWallet } from '@/hooks/useWallet';
import type { CashuState, DepositQuote, MeltOffer } from '@/lib/cashu/engine';
import { DEFAULT_MINTS, type HistoryEntry, mintHost, normalizeMint } from '@/lib/cashu/nip60';
import type { SentEntry } from '@/lib/cashu/sent';
import { displayName } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { approxUsd, satsToUsd } from '@/lib/wallet/usd';
import { cn } from '@/lib/utils';

const message = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);
const sats = (value: number) => value.toLocaleString();

async function copyText(value: string, toast: ReturnType<typeof useToast>['toast']) {
  try {
    await navigator.clipboard.writeText(value);
    toast({ title: t('Copied') });
  } catch {
    toast({ title: t('Could not copy'), variant: 'destructive' });
  }
}

/** The ecash wallet (Cashu, kept on the account's relays) on the Wallet page. */
export function CashuSection() {
  const cashu = useCashu();
  const [dialog, setDialog] = useState<'create' | 'add' | 'send' | 'receive' | 'pay' | 'mints' | null>(null);
  const toggle = (name: NonNullable<typeof dialog>) => (open: boolean) => setDialog(open ? name : null);
  const state = cashu.data;
  const price = useBitcoinPrice();
  const dollars = satsToUsd(state?.wallet ? cashu.balance : undefined, price.data);
  useResumeDeposits(!!state?.wallet);

  return (
    <section aria-label={t('Ecash')} className="space-y-4">
      {cashu.isPending ? (
        <Skeleton role="status" aria-label={t('Loading ecash')} className="h-56 rounded-3xl motion-reduce:animate-none" />
      ) : cashu.isError ? (
        <div className="rounded-2xl border bg-card p-6 text-center text-sm">
          <p role="alert" className="text-muted-foreground">{message(cashu.error, t('Could not open ecash.'))}</p>
          <Button variant="outline" size="sm" className="mt-3 rounded-full" disabled={cashu.isFetching} onClick={() => void cashu.refetch()}>{t('Try again')}</Button>
        </div>
      ) : !state?.wallet ? (
        <div className="rounded-3xl bg-amber-400 p-6 text-stone-950 shadow-sm">
          <Nut aria-hidden="true" className="size-10" />
          <h2 className="mt-3 font-display text-2xl font-extrabold">{t('Ecash wallet')}</h2>
          <p className="mt-1">{t('Instant, private sats. Get nutzaps. Kept on your relays.')}</p>
          <Button className="mt-5 rounded-full bg-stone-950 text-amber-300 hover:bg-stone-900" onClick={() => setDialog('create')}>{t('Create')}</Button>
          <BitcoinRate price={price} />
        </div>
      ) : (
        <>
          <div className="relative isolate overflow-hidden rounded-3xl border bg-card p-6 shadow-sm dark:bg-linear-to-br dark:from-stone-800 dark:to-stone-900 dark:text-white">
            <div className="flex items-center gap-2 text-sm text-muted-foreground dark:text-white/70">
              <Nut className="size-4" />
              <span className="flex-1">{t('Ecash balance')}</span>
              <TidyButton />
            </div>
            <p className="mt-4 flex items-center gap-2 font-display font-extrabold tracking-tight tabular-nums">
              <span className="text-5xl">{sats(cashu.balance)}</span>
              <span className="self-end pb-0.5 text-xl text-amber-700 dark:text-amber-400">{t('sats')}</span>
            </p>
            <div className="mt-1 min-h-5 text-sm text-muted-foreground tabular-nums dark:text-white/70">
              {dollars !== undefined && <span aria-label={t('Estimated balance in US dollars')}>{approxUsd(dollars)}</span>}
            </div>
            <p className="mt-3 min-h-5 text-sm text-muted-foreground dark:text-white/70">{t('Nutzaps arrive here.')}</p>
            <BitcoinRate price={price} />
            <Nut className="pointer-events-none absolute -end-6 -bottom-8 -z-10 size-40 rotate-12 text-amber-400/10" aria-hidden="true" />
          </div>
          <div className="grid grid-cols-4 gap-2 rounded-2xl border bg-card p-2">
            <Action icon={<Plus />} label={t('Add')} onClick={() => setDialog('add')} />
            <Action icon={<ArrowUpRight />} label={t('Send')} disabled={!cashu.balance} onClick={() => setDialog('send')} />
            <Action icon={<ArrowDownLeft />} label={t('Receive')} onClick={() => setDialog('receive')} />
            <Action icon={<Zap />} label={t('Pay')} disabled={!cashu.balance} onClick={() => setDialog('pay')} />
          </div>
          <button type="button" onClick={() => setDialog('mints')}
            className="flex w-full items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 text-start text-sm hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring">
            <span className="font-medium">{t('Mints')}</span>
            <span className="truncate text-muted-foreground" dir="ltr">{state.wallet.mints.map(mintHost).join(', ')}</span>
          </button>
          <SentTokens />
          <div>
            <h2 className="px-1 pb-2 font-display text-sm font-bold tracking-wide text-muted-foreground uppercase">{t('History')}</h2>
            <CashuHistory entries={state.history} />
          </div>
        </>
      )}

      {dialog === 'create' && <CreateDialog onOpenChange={toggle('create')} />}
      {state?.wallet && (
        <>
          {dialog === 'add' && <AddDialog mints={state.wallet.mints} onOpenChange={toggle('add')} />}
          {dialog === 'send' && <SendTokenDialog onOpenChange={toggle('send')} />}
          {dialog === 'receive' && <ReceiveTokenDialog onOpenChange={toggle('receive')} />}
          {dialog === 'pay' && <PayDialog state={state} onOpenChange={toggle('pay')} />}
          {dialog === 'mints' && <MintsDialog state={state} perMint={cashu.perMint} onOpenChange={toggle('mints')} />}
        </>
      )}
    </section>
  );
}

function Action({ icon, label, ...props }: { icon: ReactNode; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" {...props}
      className="flex flex-col items-center gap-1 rounded-xl py-2 text-xs font-semibold enabled:hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 [&_svg]:size-5">
      <span className="flex size-10 items-center justify-center rounded-full bg-amber-400/15 text-amber-700 dark:text-amber-400">{icon}</span>
      {label}
    </button>
  );
}

/** Check every proof at its mint and drop the ones spent elsewhere. */
function TidyButton() {
  const { run } = useCashuEngine();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const tidy = async () => {
    setBusy(true);
    try {
      await run((engine, ctx) => engine.tidy(ctx));
    } catch (error) {
      toast({ title: message(error, t('Could not check.')), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" aria-label={t('Check with the mints')} title={t('Check with the mints')} disabled={busy}
      className="rounded-full p-1.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" onClick={() => void tidy()}>
      <RefreshCw className={cn('size-4', busy && 'motion-safe:animate-spin')} />
    </button>
  );
}

/** Invoices for adding ecash, paid while the page was closed: their ecash is taken now. */
function useResumeDeposits(enabled: boolean) {
  const { ctx, run } = useCashuEngine();
  const { toast } = useToast();
  const pubkey = ctx?.pubkey;
  useEffect(() => {
    if (!enabled || !pubkey) return;
    let stopped = false;
    void (async () => {
      const quotes = await run(async (engine) => engine.pendingDeposits(pubkey)).catch(() => []);
      for (const quote of quotes) {
        if (stopped) return;
        const result = await run((engine, context) => engine.claimDeposit(context, quote)).catch(() => undefined);
        if (result?.status === 'issued' && result.state) toast({ title: tf('Added {sats} sats', { sats: sats(result.amount) }) });
      }
    })();
    return () => {
      stopped = true;
    };
  }, [enabled, pubkey, run, toast]);
}

function CashuHistory({ entries }: { entries: HistoryEntry[] }) {
  if (!entries.length) return <p className="rounded-2xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{t('No ecash payments yet.')}</p>;
  return (
    <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
      {entries.slice(0, 15).map((entry) => <HistoryRow key={entry.id} entry={entry} />)}
    </ul>
  );
}

function HistoryRow({ entry }: { entry: HistoryEntry }) {
  const sender = useAuthor(entry.redeemed.length ? entry.sender : undefined);
  const incoming = entry.direction === 'in';
  const title = entry.redeemed.length
    ? (entry.sender ? tf('Nutzap from {name}', { name: displayName(entry.sender, sender.data?.metadata) }) : t('Nutzap'))
    : incoming ? t('Received') : t('Sent');
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-full',
        incoming ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-muted text-muted-foreground')}>
        {incoming ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}
      </span>
      <span className="min-w-0 flex-1">
        <bdi className="block truncate font-medium">{title}</bdi>
        <span className="block text-xs text-muted-foreground"><RelativeTime seconds={entry.createdAt} interactive={false} /></span>
      </span>
      <span className={cn('font-semibold tabular-nums', incoming && 'text-emerald-600 dark:text-emerald-400')}>
        {incoming ? '+' : '−'}{sats(entry.amount)}
      </span>
    </li>
  );
}

/** Tokens handed out and not claimed yet: they can still be copied again or taken back. */
function SentTokens() {
  const { entries, check } = useSentTokens();
  const headingId = useId();
  if (!entries.length) return null;
  const tokens = check.data?.tokens;
  const failed = check.isError || !!check.data?.unchecked;
  return (
    <div>
      <h2 id={headingId} className="px-1 pb-2 font-display text-sm font-bold tracking-wide text-muted-foreground uppercase">{t('Not claimed yet')}</h2>
      {!tokens && !check.isError ? (
        <div role="status" aria-label={t('Loading')} className="divide-y overflow-hidden rounded-2xl border bg-card">
          {entries.slice(0, 3).map((entry) => (
            <div key={entry.id} className="flex items-center gap-3 px-4 py-3">
              <Skeleton className="size-9 shrink-0 rounded-full motion-reduce:animate-none max-sm:hidden" />
              <span className="flex-1 space-y-2">
                <Skeleton className="h-4 w-24 motion-reduce:animate-none" />
                <Skeleton className="h-3 w-16 motion-reduce:animate-none" />
              </span>
            </div>
          ))}
        </div>
      ) : (
        <ul aria-labelledby={headingId} className="divide-y overflow-hidden rounded-2xl border bg-card">
          {entries.map((entry) => <SentRow key={entry.id} entry={entry} token={tokens?.[entry.id]} onFailed={() => void check.refetch()} />)}
        </ul>
      )}
      {failed && (
        <p role="alert" className="px-1 pt-2 text-xs text-muted-foreground">
          {check.isError ? message(check.error, t('Could not check.')) : t('Could not check with the mint.')}
        </p>
      )}
    </div>
  );
}

function SentRow({ entry, token, onFailed }: { entry: SentEntry; token?: string; onFailed: () => void }) {
  const { run } = useCashuEngine();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const id = useId();
  // The same swap as Take back in the Send dialog; it also forgets the entry.
  const takeBack = async () => {
    if (!token) return;
    setBusy(true);
    try {
      await run((engine, ctx) => engine.receiveToken(ctx, token));
      toast({ title: t('Back in your wallet') });
    } catch (reason) {
      toast({ title: message(reason, t('Could not take it back.')), variant: 'destructive' });
      // Claimed by the receiver meanwhile: the check drops it.
      onFailed();
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-amber-400/15 text-amber-700 max-sm:hidden dark:text-amber-400">
        <Hourglass aria-hidden="true" className="size-4" />
      </span>
      <span id={id} className="min-w-0 flex-1">
        <span className="block truncate font-semibold tabular-nums">{tf('{sats} sats', { sats: sats(entry.amount) })}</span>
        <span className="block text-xs text-muted-foreground"><RelativeTime seconds={entry.at} interactive={false} /></span>
      </span>
      <Button variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Copy token')} aria-describedby={id}
        disabled={!token} onClick={() => { if (token) void copyText(token, toast); }}>
        <Copy />
      </Button>
      <Button variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" aria-describedby={id} disabled={!token || busy} onClick={() => void takeBack()}>
        {busy && <Loader2 className="motion-safe:animate-spin" />}{t('Take back')}
      </Button>
    </li>
  );
}

/* ---------- dialogs ---------- */

function Shell({ title, description, onOpenChange, busy, children }: {
  title: string; description: string; onOpenChange: (open: boolean) => void; busy?: boolean; children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!busy) onOpenChange(open); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Nut className="size-5 text-amber-600 dark:text-amber-400" />{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function Done({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <>
      <DialogBody className="flex flex-col items-center gap-3 py-4 text-center">
        <span className="flex size-14 items-center justify-center rounded-full bg-amber-400 text-stone-950"><Check className="size-7" /></span>
        <p role="status" className="font-display text-lg font-bold">{text}</p>
      </DialogBody>
      <DialogFooter className="sm:justify-center">
        <Button variant="outline" className="rounded-full" onClick={onClose}>{t('Done')}</Button>
      </DialogFooter>
    </>
  );
}

function AmountInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <SatsInput inputMode="numeric" placeholder={t('Amount (sats)')} aria-label={t('Amount in sats')} value={value} autoFocus
      onValueChange={onChange} />
  );
}

function CreateDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const { run } = useCashuEngine();
  const [chosen, setChosen] = useState<string[]>(DEFAULT_MINTS);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const otherMint = normalizeMint(other);
  const list = [...new Set([...chosen, ...(otherMint ? [otherMint] : [])])];
  const create = async () => {
    setBusy(true);
    setError(undefined);
    try {
      for (const mint of list) {
        const info = await run((engine) => engine.checkMint(mint)).catch(() => undefined);
        if (!info) throw new Error(tf('{mint} did not answer.', { mint: mintHost(mint) }));
        if (!info.nutzaps) throw new Error(tf("{mint} can't take nutzaps.", { mint: mintHost(mint) }));
      }
      await run((engine, ctx) => engine.createWallet(ctx, list));
      onOpenChange(false);
    } catch (reason) {
      setError(message(reason, t('Could not create the wallet.')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell title={t('Ecash wallet')} description={t('Pick the mints that hold your ecash.')} onOpenChange={onOpenChange} busy={busy}>
      <DialogBody className="space-y-3">
        <fieldset disabled={busy} className="space-y-2">
          {DEFAULT_MINTS.map((mint) => <MintSwitch key={mint} mint={mint} checked={chosen.includes(mint)}
            onChange={(on) => setChosen((current) => (on ? [...current, mint] : current.filter((item) => item !== mint)))} />)}
          <Input placeholder={t('Another mint (https://…)')} aria-label={t('Another mint')} dir="ltr" value={other} onChange={(event) => setOther(event.target.value)} />
        </fieldset>
        <p className="text-xs text-muted-foreground">{t('A mint holds the sats behind your ecash. Use ones you trust.')}</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogBody>
      <DialogFooter>
        <Button className="w-full rounded-xl" disabled={busy || !list.length || (!!other.trim() && !otherMint)} onClick={() => void create()}>
          {busy && <Loader2 className="motion-safe:animate-spin" />}{t('Create')}
        </Button>
      </DialogFooter>
    </Shell>
  );
}

function MintSwitch({ mint, checked, onChange }: { mint: string; checked: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-3 rounded-xl border p-3">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id} className="min-w-0 flex-1 truncate font-normal" dir="ltr">{mintHost(mint)}</Label>
    </div>
  );
}

function AddDialog({ mints, onOpenChange }: { mints: string[]; onOpenChange: (open: boolean) => void }) {
  const { run } = useCashuEngine();
  const wallet = useWallet();
  const { toast } = useToast();
  const [amount, setAmount] = useState('');
  const [mint, setMint] = useState(mints[0] ?? '');
  const [quote, setQuote] = useState<DepositQuote>();
  const [added, setAdded] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState(false);
  const [error, setError] = useState<string>();
  const checking = useRef(false);

  // Watch the mint for the payment; the ecash is taken as soon as it is paid.
  useEffect(() => {
    if (!quote || added !== undefined) return;
    let stopped = false;
    const check = async () => {
      if (checking.current) return;
      checking.current = true;
      try {
        const result = await run((engine, ctx) => engine.claimDeposit(ctx, quote));
        if (stopped) return;
        if (result.status === 'issued') setAdded(result.amount);
        else if (result.status === 'expired') setError(t('The invoice expired.'));
      } catch {
        // The mint is slow to answer: asked again in a moment.
      } finally {
        checking.current = false;
      }
    };
    const timer = setInterval(() => void check(), 3000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [quote, added, run]);

  const create = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setQuote(await run((engine, ctx) => engine.deposit(ctx, mint, wholeSats(amount))));
    } catch (reason) {
      setError(message(reason, t('Could not create an invoice.')));
    } finally {
      setBusy(false);
    }
  };

  const payFromWallet = async () => {
    if (!quote) return;
    setBusy(true);
    try {
      const backend = await wallet.connect();
      await backend.payInvoice(quote.request);
      // Paid: the mint adds the sats at its next check. Tapping again would pay twice.
      setPaid(true);
    } catch (reason) {
      toast({ title: message(reason, t('Your wallet could not pay.')), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t('Add ecash')} description={t('Pay a Lightning invoice to add sats.')} onOpenChange={onOpenChange}>
      {added !== undefined ? (
        <Done text={tf('Added {sats} sats', { sats: sats(added) })} onClose={() => onOpenChange(false)} />
      ) : !quote ? (
        <>
          <DialogBody className="space-y-3">
            <AmountInput value={amount} onChange={setAmount} />
            {mints.length > 1 && (
              <Select value={mint} onValueChange={setMint}>
                <SelectTrigger aria-label={t('Mint')} dir="ltr"><SelectValue /></SelectTrigger>
                <SelectContent>{mints.map((item) => <SelectItem key={item} value={item} dir="ltr">{mintHost(item)}</SelectItem>)}</SelectContent>
              </Select>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button className="w-full rounded-xl" disabled={busy || !(wholeSats(amount) > 0) || !mint} onClick={() => void create()}>
              {busy && <Loader2 className="motion-safe:animate-spin" />}{t('Get invoice')}
            </Button>
          </DialogFooter>
        </>
      ) : (
        <>
          <DialogBody className="flex flex-col items-center gap-3">
            <PaymentQRCode invoice={quote.request} />
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 motion-safe:animate-spin" />{tf('Waiting for {sats} sats', { sats: sats(quote.amount) })}
            </p>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </DialogBody>
          <DialogFooter className="flex-row">
            {wallet.configured ? (
              <Button className="h-11 flex-1 rounded-xl" disabled={busy || paid} onClick={() => void payFromWallet()}>
                {busy || paid ? <Loader2 className="motion-safe:animate-spin" /> : <Zap />}{paid ? t('Paid, adding…') : t('Pay from my wallet')}
              </Button>
            ) : (
              <Button asChild className="h-11 flex-1 rounded-xl"><a href={`lightning:${quote.request}`}><Zap />{t('Open wallet')}</a></Button>
            )}
            <Button variant="outline" className="h-11 rounded-xl" onClick={() => void copyText(quote.request, toast)}><Copy />{t('Copy')}</Button>
          </DialogFooter>
        </>
      )}
    </Shell>
  );
}

function SendTokenDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const { run } = useCashuEngine();
  const { toast } = useToast();
  const [amount, setAmount] = useState('');
  const [token, setToken] = useState<{ value: string; amount: number; saved: boolean }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [takenBack, setTakenBack] = useState(false);
  // A token kept on this device can be taken back later from the wallet. If it couldn't be kept,
  // it is the only copy of these sats: closing before copying it or taking it back loses them.
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const close = (open: boolean) => {
    if (open) return;
    if (token && !token.saved && !copied && !takenBack) setLeaving(true);
    else onOpenChange(false);
  };

  const create = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const result = await run((engine, ctx) => engine.sendToken(ctx, wholeSats(amount)));
      setToken({ value: result.token, amount: result.amount, saved: result.saved });
    } catch (reason) {
      setError(message(reason, t('Could not make the token.')));
    } finally {
      setBusy(false);
    }
  };

  const takeBack = async () => {
    if (!token) return;
    setBusy(true);
    setError(undefined);
    try {
      await run((engine, ctx) => engine.receiveToken(ctx, token.value));
      setTakenBack(true);
    } catch (reason) {
      setError(message(reason, t('Could not take it back.')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t('Send ecash')} description={t('Make a token anyone can redeem.')} onOpenChange={close} busy={busy}>
      {takenBack ? (
        <Done text={t('Back in your wallet')} onClose={() => onOpenChange(false)} />
      ) : !token ? (
        <>
          <DialogBody className="space-y-3">
            <AmountInput value={amount} onChange={setAmount} />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button className="w-full rounded-xl" disabled={busy || !(wholeSats(amount) > 0)} onClick={() => void create()}>
              {busy && <Loader2 className="motion-safe:animate-spin" />}{t('Make token')}
            </Button>
          </DialogFooter>
        </>
      ) : (
        <>
          <DialogBody className="flex flex-col items-center gap-3">
            {token.value.length <= 1800 && <QRCodeCanvas value={token.value} level="L" scale={4} margin={4} className="w-full! max-w-80 rounded-lg [image-rendering:pixelated]" />}
            <p className="text-center font-semibold">{tf('{sats} sats', { sats: sats(token.amount) })}</p>
            <Textarea readOnly value={token.value} dir="ltr" aria-label={t('Token')} className="max-h-28 font-mono text-xs break-all" onFocus={(event) => event.currentTarget.select()} />
            <p className="text-center text-xs text-muted-foreground">{t('Anyone with this token can take the sats. Copy it now.')}</p>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {leaving && (
              <div role="alert" className="w-full space-y-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm">
                <p>{t('These sats are only in this token. Copy it or take it back first.')}</p>
                <Button variant="ghost" className="h-11 w-full rounded-xl text-destructive" onClick={() => onOpenChange(false)}>{t('Close anyway')}</Button>
              </div>
            )}
          </DialogBody>
          <DialogFooter className="flex-row">
            <Button className="h-11 flex-1 rounded-xl" onClick={() => { setCopied(true); setLeaving(false); void copyText(token.value, toast); }}><Copy />{t('Copy')}</Button>
            <Button variant="outline" className="h-11 rounded-xl" disabled={busy} onClick={() => void takeBack()}>{t('Take back')}</Button>
          </DialogFooter>
        </>
      )}
    </Shell>
  );
}

function ReceiveTokenDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const { run } = useCashuEngine();
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<{ text: string; mint: string; amount: number } | { text: string; error: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [received, setReceived] = useState<number>();
  const shown = preview?.text === text.trim() ? preview : undefined;

  const change = (value: string) => {
    setText(value);
    setError(undefined);
    const trimmed = value.trim();
    if (!trimmed) return;
    void run(async (engine) => engine.readToken(trimmed))
      .then((token) => setPreview({ text: trimmed, mint: token.mint, amount: token.amount }))
      .catch((reason: unknown) => setPreview({ text: trimmed, error: message(reason, t('This is not a Cashu token.')) }));
  };

  const receive = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const result = await run((engine, ctx) => engine.receiveToken(ctx, text));
      setReceived(result.amount);
    } catch (reason) {
      setError(message(reason, t('Could not receive it.')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t('Receive ecash')} description={t('Paste a Cashu token.')} onOpenChange={onOpenChange} busy={busy}>
      {received !== undefined ? (
        <Done text={tf('Received {sats} sats', { sats: sats(received) })} onClose={() => onOpenChange(false)} />
      ) : (
        <>
          <DialogBody className="space-y-3">
            <Textarea autoFocus value={text} dir="ltr" placeholder="cashuB…" aria-label={t('Token')} className="min-h-24 font-mono text-xs break-all"
              disabled={busy} onChange={(event) => change(event.target.value)} />
            {shown && ('error' in shown
              ? <p role="alert" className="text-sm text-destructive">{shown.error}</p>
              : <p className="text-sm">{tf('{sats} sats from {mint}', { sats: sats(shown.amount), mint: mintHost(shown.mint) })}</p>)}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button className="w-full rounded-xl" disabled={busy || !shown || 'error' in shown} onClick={() => void receive()}>
              {busy && <Loader2 className="motion-safe:animate-spin" />}{t('Receive')}
            </Button>
          </DialogFooter>
        </>
      )}
    </Shell>
  );
}

function PayDialog({ state, onOpenChange }: { state: CashuState; onOpenChange: (open: boolean) => void }) {
  const { run } = useCashuEngine();
  const wallet = useWallet();
  const [mode, setMode] = useState<'invoice' | 'move'>('invoice');
  const [invoice, setInvoice] = useState('');
  const [amount, setAmount] = useState('');
  const [offer, setOffer] = useState<MeltOffer>();
  const [result, setResult] = useState<{ spent: number; pending: boolean }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const next = async () => {
    setBusy(true);
    setError(undefined);
    try {
      let request = invoice;
      if (mode === 'move') {
        const backend = await wallet.connect();
        request = await backend.makeInvoice(wholeSats(amount), t('From ecash'));
      }
      setOffer(await run((engine) => engine.quotePayment(state, request)));
    } catch (reason) {
      setError(message(reason, t('Could not read the invoice.')));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!offer) return;
    setBusy(true);
    setError(undefined);
    try {
      const paid = await run((engine, ctx) => engine.pay(ctx, offer));
      setResult({ spent: paid.spent, pending: paid.pending });
    } catch (reason) {
      setError(message(reason, t('The mint could not pay.')));
      setOffer(undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t('Pay with ecash')} description={t('Pay a Lightning invoice from your ecash.')} onOpenChange={onOpenChange} busy={busy}>
      {result ? (
        <Done text={result.pending ? t('Payment on its way') : tf('Paid {sats} sats', { sats: sats(result.spent) })} onClose={() => onOpenChange(false)} />
      ) : offer ? (
        <>
          <DialogBody className="space-y-2 text-center">
            <p className="font-display text-2xl font-extrabold tabular-nums">{tf('{sats} sats', { sats: sats(offer.amount) })}</p>
            <p className="text-sm text-muted-foreground">{tf('Fee up to {sats} sats', { sats: sats(offer.fee) })}</p>
            <p className="text-xs text-muted-foreground" dir="ltr">{mintHost(offer.mint)}</p>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </DialogBody>
          <DialogFooter className="flex-row">
            <Button variant="outline" className="h-11 rounded-xl" disabled={busy} onClick={() => setOffer(undefined)}>{t('Back')}</Button>
            <Button className="h-11 flex-1 rounded-xl" disabled={busy} onClick={() => void confirm()}>
              {busy ? <Loader2 className="motion-safe:animate-spin" /> : <Zap />}{t('Pay')}
            </Button>
          </DialogFooter>
        </>
      ) : (
        <>
          <DialogBody className="space-y-3">
            {wallet.configured && (
              <div role="radiogroup" aria-label={t('Pay to')} className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 text-sm font-semibold">
                {(['invoice', 'move'] as const).map((item) => (
                  <button key={item} type="button" role="radio" aria-checked={mode === item} onClick={() => setMode(item)}
                    className={cn('rounded-lg py-1.5 focus-visible:outline-2 focus-visible:outline-ring', mode === item && 'bg-background shadow-sm')}>
                    {item === 'invoice' ? t('An invoice') : t('My wallet')}
                  </button>
                ))}
              </div>
            )}
            {mode === 'invoice'
              ? <Textarea autoFocus value={invoice} dir="ltr" placeholder="lnbc…" aria-label={t('Lightning invoice')} className="min-h-24 font-mono text-xs break-all"
                  onChange={(event) => setInvoice(event.target.value)} />
              : <AmountInput value={amount} onChange={setAmount} />}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button className="w-full rounded-xl" disabled={busy || (mode === 'invoice' ? !invoice.trim() : !(wholeSats(amount) > 0))} onClick={() => void next()}>
              {busy && <Loader2 className="motion-safe:animate-spin" />}{t('Next')}
            </Button>
          </DialogFooter>
        </>
      )}
    </Shell>
  );
}

function MintsDialog({ state, perMint, onOpenChange }: { state: CashuState; perMint: Map<string, number>; onOpenChange: (open: boolean) => void }) {
  const { run } = useCashuEngine();
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const mints = state.wallet?.mints ?? [];
  // Mints holding sats this wallet doesn't list (received in a token, say) are shown too.
  const all = [...new Set([...mints, ...perMint.keys()])];

  const save = async (list: string[]) => {
    setBusy(true);
    setError(undefined);
    try {
      await run((engine, ctx) => engine.saveMints(ctx, list));
      return true;
    } catch (reason) {
      setError(message(reason, t('Could not save.')));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const mint = normalizeMint(adding);
    if (!mint) {
      setError(t('Only https mints are supported.'));
      return;
    }
    setBusy(true);
    const info = await run((engine) => engine.checkMint(mint)).catch(() => undefined);
    setBusy(false);
    if (!info) setError(tf('{mint} did not answer.', { mint: mintHost(mint) }));
    else if (!info.nutzaps) setError(tf("{mint} can't take nutzaps.", { mint: mintHost(mint) }));
    else if (await save([...mints, mint])) setAdding('');
  };

  return (
    <Shell title={t('Mints')} description={t('Where your ecash is kept. People send nutzaps to these.')} onOpenChange={onOpenChange} busy={busy}>
      <DialogBody className="space-y-3">
        <ul className="divide-y rounded-xl border">
          {all.map((mint) => {
            const held = perMint.get(mint) ?? 0;
            const listed = mints.includes(mint);
            return (
              <li key={mint} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium" dir="ltr">{mintHost(mint)}</span>
                  <span className="block text-xs text-muted-foreground">{tf('{sats} sats', { sats: sats(held) })}{!listed && ` · ${t('Not listed')}`}</span>
                </span>
                {listed ? (
                  <Button variant="ghost" size="icon" className="rounded-full" aria-label={tf('Remove {mint}', { mint: mintHost(mint) })}
                    title={held ? t('Move the sats out first.') : undefined} disabled={busy || held > 0 || mints.length < 2}
                    onClick={() => void save(mints.filter((item) => item !== mint))}>
                    <Trash2 />
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" className="rounded-full" disabled={busy} onClick={() => void save([...mints, mint])}>{t('Add')}</Button>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex gap-2">
          <Input placeholder={t('Another mint (https://…)')} aria-label={t('Another mint')} dir="ltr" value={adding} disabled={busy}
            onChange={(event) => setAdding(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void add(); }} />
          <Button variant="outline" disabled={busy || !adding.trim()} onClick={() => void add()}>{busy ? <Loader2 className="motion-safe:animate-spin" /> : <Plus />}{t('Add')}</Button>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogBody>
    </Shell>
  );
}
