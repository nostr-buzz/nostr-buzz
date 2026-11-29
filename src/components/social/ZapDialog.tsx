import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Loader2, Wallet, Zap } from 'lucide-react';
import { makeZapRequest } from 'nostr-tools/nip57';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { useAppContext } from '@/hooks/useAppContext';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useToast } from '@/hooks/useToast';
import { useWallet } from '@/hooks/useWallet';
import { nowSeconds } from '@/lib/dm/nip17';
import { uniqueRelays } from '@/lib/dm/relays';
import { displayName } from '@/lib/format';
import { cn } from '@/lib/utils';
import { fetchLnurlPay, fetchZapInvoice, lnurlOf, payWithWebLN } from '@/lib/zap';

const PRESETS = [21, 100, 500, 1000, 5000, 21000];

type Step = { name: 'amount' } | { name: 'working' } | { name: 'invoice'; invoice: string; sats: number } | { name: 'done'; sats: number };

/** Zap a person (or one of their posts) with Lightning. */
export function ZapDialog({
  pubkey,
  event,
  open,
  onOpenChange,
}: {
  pubkey: string;
  /** The post being zapped, if any. */
  event?: NostrEvent;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const discovery = useDiscoveryRelays();
  const author = useAuthor(pubkey);
  const { toast } = useToast();
  const wallet = useWallet();
  const queryClient = useQueryClient();
  const [sats, setSats] = useState(1000);
  const [custom, setCustom] = useState('');
  const [comment, setComment] = useState('');
  const [step, setStep] = useState<Step>({ name: 'amount' });
  const name = displayName(pubkey, author.data?.metadata);
  const amount = custom ? Math.floor(Number(custom)) : sats;
  const relays = uniqueRelays([...config.relayMetadata.relays.filter((relay) => relay.write).map((relay) => relay.url), ...discovery]).slice(0, 5);

  const close = (value: boolean) => {
    onOpenChange(value);
    if (!value) setStep({ name: 'amount' });
  };

  const zap = async () => {
    const lnurl = lnurlOf(author.data?.metadata);
    if (!user || !lnurl || !(amount > 0)) return;
    setStep({ name: 'working' });
    try {
      const pay = await fetchLnurlPay(lnurl, AbortSignal.timeout(10_000));
      const msats = amount * 1000;
      // A signed zap request makes it a public zap; wallets without Nostr support get a plain payment.
      const zapRequest = pay.allowsNostr
        ? await user.signer.signEvent(
            makeZapRequest(event ? { event, amount: msats, comment, relays } : { pubkey, amount: msats, comment, relays }),
          )
        : undefined;
      const invoice = await fetchZapInvoice(pay, zapRequest, msats, comment);
      // One tap: pay with the wallet connected in the Wallet app.
      if (wallet.configured) {
        try {
          const backend = await wallet.connect();
          await backend.payInvoice(invoice);
          setStep({ name: 'done', sats: amount });
          void queryClient.invalidateQueries({ queryKey: ['wallet'] });
          return;
        } catch (error) {
          toast({ title: "Your wallet couldn't pay", description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
        }
      }
      try {
        if (await payWithWebLN(invoice)) {
          setStep({ name: 'done', sats: amount });
          return;
        }
      } catch {
        // The browser wallet was closed or failed: show the invoice instead.
      }
      setStep({ name: 'invoice', invoice, sats: amount });
    } catch (error) {
      setStep({ name: 'amount' });
      toast({ title: 'Could not zap', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  };

  // Paying in another app: watch for the zap receipt so the dialog can say it worked.
  const invoice = step.name === 'invoice' ? step.invoice : undefined;
  const invoiceSats = step.name === 'invoice' ? step.sats : 0;
  useEffect(() => {
    if (!invoice) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const filter = { kinds: [9735], '#p': [pubkey], since: nowSeconds() - 120 };
        for await (const message of nostr.req([filter], { signal: controller.signal, relays })) {
          if (message[0] !== 'EVENT') continue;
          if (message[2].tags.some(([tagName, value]) => tagName === 'bolt11' && value === invoice)) {
            setStep({ name: 'done', sats: invoiceSats });
            break;
          }
        }
      } catch {
        // Closed or offline: the user can still close the dialog after paying.
      }
    })();
    return () => controller.abort();
    // relays is rebuilt each render; the receipt watch only needs to restart for a new invoice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoice, pubkey, nostr]);

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: 'Invoice copied' });
    } catch {
      toast({ title: 'Could not copy', variant: 'destructive' });
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Zap className="size-5 fill-amber-400 text-amber-500" /> Zap <span dir="auto" className="truncate">{name}</span>
          </DialogTitle>
          <DialogDescription>{event ? 'Send sats for this post.' : 'Send sats with Lightning.'}</DialogDescription>
        </DialogHeader>

        {(step.name === 'amount' || step.name === 'working') && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setSats(preset);
                    setCustom('');
                  }}
                  className={cn(
                    'rounded-xl border px-2 py-2.5 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    !custom && sats === preset ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'hover:bg-accent',
                  )}
                >
                  ⚡ {preset.toLocaleString()}
                </button>
              ))}
            </div>
            <Input
              inputMode="numeric"
              placeholder="Other amount (sats)"
              aria-label="Other amount in sats"
              value={custom}
              onChange={(eventChange) => setCustom(eventChange.target.value.replace(/\D/g, '').slice(0, 9))}
            />
            <Input
              placeholder="Comment (optional)"
              aria-label="Comment"
              maxLength={140}
              value={comment}
              dir="auto"
              onChange={(eventChange) => setComment(eventChange.target.value)}
            />
            <Button className="h-11 w-full rounded-xl" disabled={!user || !(amount > 0) || step.name === 'working'} onClick={() => void zap()}>
              {step.name === 'working' ? <Loader2 className="animate-spin" /> : <Zap />}
              {user ? `Zap ${amount > 0 ? amount.toLocaleString() : ''} sats` : 'Log in to zap'}
            </Button>
          </div>
        )}

        {step.name === 'invoice' && (
          <div className="flex flex-col items-center gap-4">
            <QRCodeCanvas value={`lightning:${step.invoice}`} size={220} className="rounded-xl bg-white p-2" />
            <p className="text-center text-sm text-muted-foreground">
              Pay {step.sats.toLocaleString()} sats with any Lightning wallet. This closes by itself once it's paid.
            </p>
            <div className="flex w-full gap-2">
              <Button asChild className="h-11 flex-1 rounded-xl">
                <a href={`lightning:${step.invoice}`}>
                  <Wallet /> Open wallet
                </a>
              </Button>
              <Button variant="outline" className="h-11 rounded-xl" onClick={() => void copy(step.invoice)}>
                <Copy /> Copy
              </Button>
            </div>
          </div>
        )}

        {step.name === 'done' && (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-amber-400 text-stone-950">
              <Check className="size-7" />
            </span>
            <p className="font-display text-lg font-bold">Zapped {step.sats.toLocaleString()} sats</p>
            <Button variant="outline" className="rounded-full" onClick={() => close(false)}>
              Done
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
