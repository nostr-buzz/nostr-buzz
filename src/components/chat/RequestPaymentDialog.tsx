import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SatsInput } from '@/components/wallet/SatsInput';
import { wholeSats } from '@/lib/wallet/amount';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useWallet } from '@/hooks/useWallet';
import { chatInvoice } from '@/lib/dm/paymentRequest';
import { readStoredWallet } from '@/lib/wallet/storage';
import { t } from '@/lib/i18n';

export function RequestPaymentDialog({ conversationId, onClose }: { conversationId: string; onClose(): void }) {
  const { user } = useCurrentUser();
  const { configured, connect } = useWallet();
  const { sendText } = useDM();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef<AbortController | null>(null);
  useEffect(() => () => attempt.current?.abort(), []);
  const sats = wholeSats(amount, Number.MAX_SAFE_INTEGER);
  const valid = sats > 0;

  async function submit() {
    if (!valid || !user || attempt.current) return;
    const controller = new AbortController();
    attempt.current = controller;
    setBusy(true);
    setError('');
    try {
      const instance = readStoredWallet(user.pubkey)?.instance;
      const backend = await connect();
      controller.signal.throwIfAborted();
      const invoice = await backend.makeInvoice(sats, note.trim() || t('Payment request'));
      controller.signal.throwIfAborted();
      const content = 'lightning:' + invoice.replace(/^lightning:/i, '') + (note.trim() ? '\n\n' + note.trim() : '');
      const terms = chatInvoice(content);
      if (!terms || terms.sats !== sats || terms.expiresAt <= Date.now() / 1000) throw new Error(t('The wallet returned an invalid invoice.'));
      if (readStoredWallet(user.pubkey)?.instance !== instance) throw new Error(t('The wallet changed while opening.'));
      // The messenger owns delivery and retries once the message enters its outbox.
      await sendText(conversationId, content);
      if (!controller.signal.aborted) onClose();
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : t('Could not send the payment request.'));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      attempt.current = null;
    }
  }

  return <Dialog open onOpenChange={value => { if (!value && !attempt.current) onClose(); }}>
    <DialogContent showCloseButton={!busy} className="sm:max-w-sm" aria-describedby={undefined}>
      <DialogHeader><DialogTitle>{t('Request payment')}</DialogTitle></DialogHeader>
      {configured ? <>
        <DialogBody><form id="chat-request-payment" className="space-y-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <div className="space-y-2"><Label htmlFor="chat-request-amount">{t('Amount in sats')}</Label>
            <SatsInput id="chat-request-amount" inputMode="numeric" dir="ltr" autoFocus value={amount} disabled={busy}
              maximum={Number.MAX_SAFE_INTEGER} onValueChange={setAmount} /></div>
          <div className="space-y-2"><Label htmlFor="chat-request-note">{t('Description (optional)')}</Label>
            <Input id="chat-request-note" maxLength={140} dir="auto" value={note} disabled={busy} onChange={event => setNote(event.target.value)} /></div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form></DialogBody>
        <DialogFooter><Button type="submit" form="chat-request-payment" disabled={!valid || busy}>{busy ? t('Sending…') : t('Send request')}</Button></DialogFooter>
      </> : <><DialogBody><p>{t('Connect a wallet to request a payment.')}</p></DialogBody>
        <DialogFooter><Button asChild><Link to="/wallet">{t('Open wallet')}</Link></Button></DialogFooter></>}
    </DialogContent>
  </Dialog>;
}
