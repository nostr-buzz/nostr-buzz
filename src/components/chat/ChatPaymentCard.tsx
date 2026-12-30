import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock3, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useDM } from '@/hooks/useDM';
import { useWallet } from '@/hooks/useWallet';
import { type ChatInvoice, chatInvoiceState, hasChatReceipt, paymentReceiptText } from '@/lib/dm/paymentRequest';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { t, tf } from '@/lib/i18n';
import { verifiedPreimage } from '@/lib/wallet/bolt11';
import { NwcPaymentRejectedError } from '@/lib/wallet/nwc';
import { alreadyPaid, payInvoiceWithNote } from '@/lib/wallet/paymentNotes';
import { readStoredWallet } from '@/lib/wallet/storage';

type Attempt = 'pending' | 'completed';
function readAttempt(key: string): Attempt | null {
  try {
    const value = localStorage.getItem(key);
    return value === 'pending' || value === 'completed' ? value : null;
  } catch { return null; }
}

export function ChatPaymentCard({ message, terms, conversation, viewer }: {
  message: ChatMessage; terms: ChatInvoice; conversation: Conversation; viewer: string;
}) {
  'use no memo'; // Reads the saved payment while rendering: memoized, it would keep the first answer.
  const wallet = useWallet();
  const { sendText } = useDM();
  const client = useQueryClient();
  const mine = message.pubkey === viewer;
  const instance = wallet.configured && readStoredWallet(viewer)?.instance;
  const attemptKey = 'nostr-buzz:chat-payment:' + viewer + ':' + instance + ':' + terms.paymentHash;
  const [, refresh] = useState(0);
  const attempt = !mine && instance ? readAttempt(attemptKey) : null;
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(() => terms.expiresAt <= Date.now() / 1000);
  const submitting = useRef(false);
  const mounted = useRef(true);
  const acknowledged = useRef('');
  const receipt = hasChatReceipt(conversation.messages, message, terms.paymentHash);
  const backend = wallet.backend;
  const { configured, status: walletStatus, connect } = wallet;
  const direction = mine ? 'incoming' : 'outgoing';
  const watch = !!backend && !receipt && (mine || !!attempt || confirm);
  const query = useQuery({
    queryKey: ['wallet', 'chat-invoice', viewer, instance, terms.paymentHash, direction],
    queryFn: async ({signal}) => backend ? (await chatInvoiceState(backend, terms, direction, signal) ?? null) : null,
    enabled: watch,
    refetchInterval: q => watch && q.state.data !== 'completed' && (!expired || attempt === 'pending') ? 20_000 : false,
    staleTime: 15_000, retry: false,
  });
  const paid = receipt || query.data === 'completed' || attempt === 'completed';
  const pending = !paid && !mine && (attempt === 'pending' || query.data === 'pending');
  const fee = useQuery({ queryKey: ['wallet', 'chat-fee', viewer, instance, terms.paymentHash],
    queryFn: () => backend?.estimateFee?.(terms.invoice) ?? null, enabled: confirm && !!backend, retry: false, staleTime: 15_000 });
  useEffect(() => {
    mounted.current = true;
    const changed = (event: StorageEvent) => { if (event.key === attemptKey) refresh(n => n + 1); };
    window.addEventListener('storage', changed);
    return () => { mounted.current = false; window.removeEventListener('storage', changed); };
  }, [attemptKey]);
  useEffect(() => {
    if (expired) return;
    let timer: number;
    function check() {
      const remaining = terms.expiresAt * 1000 - Date.now();
      if (remaining <= 0) setExpired(true);
      else timer = window.setTimeout(check, Math.min(2_147_483_647, remaining));
    }
    check();
    return () => clearTimeout(timer);
  }, [terms.expiresAt, expired]);
  useEffect(() => {
    // Only an outgoing invoice from this account can wake its wallet to check a deposit.
    if (mine && !expired && !receipt && configured && walletStatus === 'idle') void connect().catch(() => {});
  }, [mine, expired, receipt, configured, walletStatus, connect]);
  useEffect(() => {
    if (!watch || !backend || paid) return;
    return backend.subscribe?.(() => { void client.invalidateQueries({ queryKey: ['wallet', 'chat-invoice', viewer, instance, terms.paymentHash, direction] }); });
  }, [backend, watch, paid, client, viewer, instance, terms.paymentHash, direction]);
  useEffect(() => {
    if (!mine || receipt || query.data !== 'completed' || acknowledged.current === terms.paymentHash || message.status === 'failed') return;
    acknowledged.current = terms.paymentHash;
    void sendText(conversation.id, paymentReceiptText(message, terms.paymentHash), { noWait: true }).catch(() => {
      // Failed deliveries remain in the regular DM outbox and can be retried there.
    });
  }, [mine, receipt, query.data, message, terms.paymentHash, sendText, conversation.id]);

  async function openWallet() {
    try {
      setError('');
      const connected = await wallet.connect();
      if (!mounted.current) return;
      if (!mine && !pending) { setConfirm(true); return; }
      const state = await chatInvoiceState(connected, terms, direction, AbortSignal.timeout(90_000));
      if (!mounted.current || readStoredWallet(viewer)?.instance !== instance) return;
      client.setQueryData(['wallet', 'chat-invoice', viewer, instance, terms.paymentHash, direction], state ?? null);
      // A failed lookup or an empty history never releases a payment for another attempt.
      if (!mine && state === 'failed' && readAttempt(attemptKey) === 'pending' && !submitting.current) {
        localStorage.removeItem(attemptKey);
        refresh(n => n + 1);
      }
    } catch (err) { if (mounted.current) setError(err instanceof Error ? err.message : t('Could not open the wallet.')); }
  }

  async function pay() {
    if (!backend || !instance || submitting.current || paid || pending) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    const submit = async () => {
      if (!mounted.current) return;
      if (terms.expiresAt <= Date.now() / 1000) throw new Error(t('Invoice expired'));
      if (readStoredWallet(viewer)?.instance !== instance) throw new Error(t('The wallet changed while opening.'));
      if (readAttempt(attemptKey)) throw new Error(t('Check the previous payment in your wallet.'));
      localStorage.setItem(attemptKey, 'pending');
      let proof: string | undefined;
      try {
        const result = await payInvoiceWithNote(backend, terms.invoice, '');
        const matches = result.paymentHash === undefined || result.paymentHash === terms.paymentHash;
        if (matches && !result.pending) proof = verifiedPreimage(result.preimage, terms.paymentHash);
        if (proof || (matches && !result.pending && backend.kind === 'spark' && result.transferId)) {
          localStorage.setItem(attemptKey, 'completed');
        }
      } catch (reason) {
        const definiteFailure = reason instanceof NwcPaymentRejectedError || (reason instanceof Error && /insufficient|not enough|sats stay in your wallet|not authorized|permission denied|user rejected|quota exceeded|invoice has expired/i.test(reason.message));
        if (definiteFailure && !alreadyPaid(reason)) localStorage.removeItem(attemptKey);
        else if (mounted.current) setConfirm(false);
        throw reason;
      }
      if (mounted.current) {
        setConfirm(false);
        if (proof) void sendText(conversation.id, paymentReceiptText(message, terms.paymentHash, proof), { noWait: true }).catch(() => {});
      }
      void client.invalidateQueries({ queryKey: ['wallet'] });
    };
    try {
      if (navigator.locks) await navigator.locks.request(attemptKey, submit);
      else await submit();
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : t('The payment failed.'));
    } finally {
      submitting.current = false;
      if (mounted.current) { refresh(n => n + 1); setBusy(false); }
    }
  }

  const status = paid ? t('Paid') : pending ? t('Payment pending') : expired ? t('Invoice expired') : t('Awaiting payment');
  return <div className="grid min-w-[min(12rem,52vw)] gap-2 py-1">
    <div className="flex items-center gap-2 text-xs font-semibold"><Zap className="size-4" />{t('Payment request')}</div>
    <strong className="text-xl tabular-nums">{tf('{n} sats', { n: terms.sats.toLocaleString() })}</strong>
    {terms.note && <p dir="auto" className="text-sm wrap-anywhere">{terms.note}</p>}
    <span role="status" className="flex items-center gap-1 text-xs">{paid ? <Check className="size-4" /> : <Clock3 className="size-3.5" />}{status}</span>
    {!paid && (mine || pending || !expired) && (wallet.configured
      ? <Button variant={mine || pending ? 'ghost' : 'default'} size="sm" onClick={() => void openWallet()}>
        {mine || pending ? t('Check payment') : t('Pay')}</Button>
      : !mine && <Button asChild size="sm"><Link to="/wallet">{t('Open wallet')}</Link></Button>)}
    {error && !confirm && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {confirm && <Dialog open onOpenChange={open => { if (!open && !submitting.current) setConfirm(false); }}>
      <DialogContent className="sm:max-w-sm" showCloseButton={!busy} aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('Confirm payment')}</DialogTitle></DialogHeader>
        <DialogBody className="space-y-3">
          <p className="text-3xl font-bold">{tf('{n} sats', { n: terms.sats.toLocaleString() })}</p>
          {terms.note && <p dir="auto" className="wrap-anywhere">{terms.note}</p>}
          <p className="text-sm text-muted-foreground">{fee.data === 0 ? t('No fee') : typeof fee.data === 'number'
            ? tf('Estimated fee: {n} sats', {n: fee.data}) : backend?.estimateFee && fee.isFetching ? t('Checking the fee…') : t('Fee determined by your wallet.')}</p>
          {fee.isError && <Button variant="outline" size="sm" onClick={() => void fee.refetch()}>{t('Retry fee estimate')}</Button>}
          {query.isError && <div className="space-y-2"><p role="alert" className="text-sm">{t('Could not verify this payment in wallet history.')}</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t('Retry')}</Button></div>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {(paid || pending || expired) && <p role="status">{status}</p>}
        </DialogBody>
        <DialogFooter><Button disabled={busy || expired || paid || pending || !query.isSuccess || query.isFetching || fee.isFetching || fee.isError} onClick={() => void pay()}>
          {busy ? t('Paying…') : t('Confirm payment')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </div>;
}
