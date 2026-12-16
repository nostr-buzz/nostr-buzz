import { bech32 } from '@scure/base';
import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { PaymentQRCode } from '@/components/wallet/PaymentQRCode';
import { useInvoiceExpired } from '@/hooks/useWalletInvoiceStatus';
import { useToast } from '@/hooks/useToast';
import { useWallet } from '@/hooks/useWallet';
import { locale, t, tf } from '@/lib/i18n';
import { readHistoryInvoice } from '@/lib/wallet/bolt11';
import { sharedPaymentRequest } from '@/lib/wallet/paymentRequest';

/** This public page only hands a verified invoice or Lightning address to the payer's wallet. */
function readLink(fragment: string) {
  const { step } = sharedPaymentRequest(fragment);
  if (step.name === 'confirm') {
    const terms = readHistoryInvoice(step.invoice)!;
    return { code: terms.invoice, invoice: terms.invoice, description: terms.description, title: tf('{n} sats', { n: step.sats.toLocaleString(locale()) }) };
  }
  const code = bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode(step.lnurl)), false);
  return { code, title: step.label };
}

export default function PaymentLinkPage() {
  const { hash } = useLocation();
  const { toast } = useToast();
  const wallet = useWallet();
  const navigate = useNavigate();
  const result = useMemo(() => {
    try { return { payment: readLink(hash) }; }
    catch (error) { return { error: error instanceof URIError ? t('Invalid payment link') : error instanceof Error ? t(error.message) : t('Invalid payment link') }; }
  }, [hash]);
  const payment = result.payment;
  const expired = useInvoiceExpired(payment?.invoice);
  return <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
    <h1 className="font-display text-4xl font-bold">{t('Payment request')}</h1>
    {payment && !expired ? <>
      <p dir="auto" className="break-all text-xl font-semibold">{payment.title}</p>
      {payment.description && <p dir="auto" className="break-words">{payment.description}</p>}
      <PaymentQRCode invoice={payment.code} />
      {/* Someone using only the built-in wallet has no wallet app for a lightning: link to open. */}
      {wallet.configured && (
        <Button className="h-12 rounded-full" onClick={() => {
          wallet.setIncomingScan({ type: 'payment', request: sharedPaymentRequest(hash) });
          navigate('/wallet');
        }}>{t('Pay')}</Button>
      )}
      <Button asChild variant={wallet.configured ? 'outline' : 'default'} className="h-12 rounded-full"><a href={`lightning:${payment.code}`}>{t('Open wallet')}</a></Button>
      <Button variant="outline" className="h-12 rounded-full" onClick={async () => {
        try { await navigator.clipboard.writeText(payment.code); toast({ title: t('Copied') }); }
        catch { toast({ title: t('Could not copy'), variant: 'destructive' }); }
      }}>{t('Copy payment request')}</Button>
    </> : <p role="alert">{expired ? t('Invoice expired') : result.error}</p>}
  </main>;
}
