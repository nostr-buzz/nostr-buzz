import { Loader2 } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SendDialog } from '@/components/wallet/WalletDialogs';
import { useAuthor } from '@/hooks/useAuthor';
import { useDM } from '@/hooks/useDM';
import { useWallet } from '@/hooks/useWallet';
import { locale, t, tf } from '@/lib/i18n';
import { type PaymentRequest, paymentRequest } from '@/lib/wallet/paymentRequest';

type Backend = Awaited<ReturnType<ReturnType<typeof useWallet>['connect']>>;

/**
 * Send sats to the person in a chat: the wallet's own Send window, opened on their Lightning
 * address. A plain private payment (no public zap), followed by a line in the chat saying so.
 */
export function SendSatsDialog({ conversationId, pubkey, onClose }: { conversationId: string; pubkey: string; onClose(): void }) {
  const { configured, backend: ready, connect } = useWallet();
  const { sendText } = useDM();
  const author = useAuthor(pubkey);
  const address = author.data?.metadata?.lud16?.trim();
  const request = useMemo((): PaymentRequest | undefined => {
    if (!address) return undefined;
    try {
      const parsed = paymentRequest(address);
      return parsed.step.name === 'amount' ? parsed : undefined;
    } catch {
      return undefined;
    }
  }, [address]);
  const [opened, setOpened] = useState<Backend>();
  const [error, setError] = useState('');
  const backend = ready ?? opened;
  useEffect(() => {
    if (!configured || backend || !request) return;
    let stopped = false;
    connect().then(
      value => { if (!stopped) setOpened(value); },
      reason => { if (!stopped) setError(reason instanceof Error ? reason.message : t('Could not open the wallet.')); },
    );
    return () => { stopped = true; };
  }, [configured, backend, request, connect]);

  if (configured && request && backend) {
    return (
      <SendDialog open backend={backend} scanned={request} onOpenChange={open => { if (!open) onClose(); }}
        onPaid={sats => void sendText(conversationId, tf('⚡ Sent {n} sats', { n: sats.toLocaleString(locale()) })).catch(() => {})} />
    );
  }

  let body: ReactNode;
  let footer: ReactNode = <Button variant="outline" onClick={onClose}>{t('Close')}</Button>;
  if (!configured) {
    body = <p>{t('Connect a wallet to send sats.')}</p>;
    footer = <Button asChild><Link to="/wallet">{t('Open wallet')}</Link></Button>;
  } else if (author.isLoading && !author.data) {
    body = <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />{t('Loading')}</p>;
  } else if (!request) {
    body = <p>{t('This person has no Lightning address yet.')}</p>;
  } else if (error) {
    body = <p role="alert" className="text-destructive">{error}</p>;
  } else {
    body = <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />{t('Opening wallet…')}</p>;
  }
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('Send sats')}</DialogTitle></DialogHeader>
        <DialogBody>{body}</DialogBody>
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
