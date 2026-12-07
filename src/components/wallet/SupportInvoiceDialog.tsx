import { Copy, QrCode } from 'lucide-react';
import { makeZapRequest } from 'nostr-tools/nip57';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { PaymentQRCode } from '@/components/wallet/PaymentQRCode';
import { SupportInvoiceForm, type SupportInvoice } from '@/components/wallet/SupportInvoiceForm';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { signInteraction } from '@/lib/social/signInteraction';
import { SUPPORT_LNURL, SUPPORT_RECIPIENT } from '@/lib/social/supporters';

export function SupportInvoiceDialog({ variant = 'outline', className }: { variant?: 'outline' | 'default'; className?: string }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button variant={variant} size="sm" className={cn('h-auto min-h-8 max-w-full whitespace-normal py-1 has-[>svg]:px-1.5', className)}><QrCode />{t('Get a Lightning invoice')}</Button>
    </DialogTrigger>
    {open && <SupportInvoiceSession />}
  </Dialog>;
}

function SupportInvoiceSession() {
  const { user } = useCurrentUser();
  return <SupportInvoiceContent key={user?.pubkey ?? 'guest'} user={user} />;
}

function SupportInvoiceContent({ user }: Pick<ReturnType<typeof useCurrentUser>, 'user'>) {
  const relays = useDiscoveryRelays();
  const { toast } = useToast();
  const [result, setResult] = useState<SupportInvoice>();
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, result.expiresAt * 1000 - Date.now()));
    return () => window.clearTimeout(timer);
  }, [result]);

  async function copyInvoice() {
    if (!result) return;
    if (result.expiresAt * 1000 <= Date.now()) { setExpired(true); return; }
    try {
      await navigator.clipboard.writeText(result.invoice);
      toast({ title: t('Invoice copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  }

  return <DialogContent className="sm:max-w-sm">
    <DialogHeader>
      <DialogTitle>{t('Support nostr.buzz')}</DialogTitle>
      <DialogDescription>{result
        ? tf('Pay {sats} sats with a Lightning wallet.', { sats: result.sats.toLocaleString(locale()) })
        : t('Create a fixed-amount invoice to scan or copy into your Lightning wallet.')}</DialogDescription>
    </DialogHeader>
    {result ? <>
      <DialogBody className="space-y-3">
        {expired ? <p role="status">{t('Invoice expired')}</p> : <>
          <PaymentQRCode invoice={result.invoice} />
          <Input readOnly value={result.invoice} aria-label={t('Lightning invoice')} dir="ltr" className="font-mono text-xs" onFocus={e => e.target.select()} />
        </>}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={() => { setResult(undefined); setExpired(false); }}>{t('New invoice')}</Button>
        {!expired && <Button onClick={() => void copyInvoice()}><Copy />{t('Copy invoice')}</Button>}
      </DialogFooter>
    </> : <SupportInvoiceForm lnurl={SUPPORT_LNURL} external onInvoice={setResult}
      signZap={user && ((amount, comment) => signInteraction(user, makeZapRequest({
        pubkey: SUPPORT_RECIPIENT, amount, comment, relays: relays.slice(0, 5),
      })))} />}
  </DialogContent>;
}
