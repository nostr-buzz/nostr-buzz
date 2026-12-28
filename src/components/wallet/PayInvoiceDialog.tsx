import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SendDialog } from '@/components/wallet/WalletDialogs';
import { useWallet } from '@/hooks/useWallet';
import { t } from '@/lib/i18n';
import { type PaymentRequest, paymentRequest } from '@/lib/wallet/paymentRequest';

type Backend = Awaited<ReturnType<ReturnType<typeof useWallet>['connect']>>;

/** Pay one invoice from the wallet's own Send window: its amount shows there, and nothing is paid until it is confirmed. */
export function PayInvoiceDialog({ invoice, onPaid, onClose }: { invoice: string; onPaid: () => void; onClose: () => void }) {
  const { configured, backend: ready, connect } = useWallet();
  const [opened, setOpened] = useState<Backend>();
  const [error, setError] = useState('');
  const [request] = useState((): PaymentRequest | string => {
    try {
      const parsed = paymentRequest(invoice);
      return parsed.step.name === 'confirm' ? parsed : t("This invoice can't be read.");
    } catch (reason) {
      return reason instanceof Error ? reason.message : t("This invoice can't be read.");
    }
  });
  const backend = ready ?? opened;
  const payable = typeof request !== 'string';
  useEffect(() => {
    if (!configured || backend || !payable) return;
    let stopped = false;
    connect().then(
      value => { if (!stopped) setOpened(value); },
      (reason: unknown) => { if (!stopped) setError(reason instanceof Error ? reason.message : t('Could not open the wallet.')); },
    );
    return () => { stopped = true; };
  }, [configured, backend, payable, connect]);

  if (configured && backend && payable) {
    return <SendDialog open backend={backend} scanned={request} onOpenChange={open => { if (!open) onClose(); }} onPaid={onPaid} />;
  }
  const problem = payable ? error : request;
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('Send sats')}</DialogTitle></DialogHeader>
        <DialogBody>
          {problem ? <p role="alert" className="text-destructive">{problem}</p>
            : !configured ? <p>{t('Connect a wallet to send sats.')}</p>
            : <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />{t('Opening wallet…')}</p>}
        </DialogBody>
        <DialogFooter>
          {!configured && !problem ? <Button asChild><Link to="/wallet">{t('Open wallet')}</Link></Button>
            : <Button variant="outline" onClick={onClose}>{t('Close')}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
