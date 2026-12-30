import { Check, Clock3, ReceiptText } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuthor } from '@/hooks/useAuthor';
import { useDM } from '@/hooks/useDM';
import { useWallet } from '@/hooks/useWallet';
import { type BillSplit, paidMembers, splitMarkText, splitPaidText } from '@/lib/dm/billSplit';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { t, tf } from '@/lib/i18n';
import { decodeMainnetInvoice, verifiedPreimage } from '@/lib/wallet/bolt11';
import { NwcPaymentRejectedError } from '@/lib/wallet/nwc';
import { alreadyPaid, payInvoiceWithNote } from '@/lib/wallet/paymentNotes';
import { fetchLnurlPay, fetchZapInvoice, lnurlOf } from '@/lib/zap';

type Attempt = 'pending' | 'completed';
function readAttempt(key: string): Attempt | null {
  try {
    const value = localStorage.getItem(key);
    return value === 'pending' || value === 'completed' ? value : null;
  } catch { return null; }
}

/** Rows shown before "Show all". */
const FOLDED = 5;

/** A bill split in a group: each member's share, who has paid, and paying one's own. */
export function BillSplitCard({ message, split, conversation, viewer }: {
  message: ChatMessage; split: BillSplit; conversation: Conversation; viewer: string;
}) {
  'use no memo'; // Reads the saved payment while rendering: memoized, it would keep the first answer.
  const wallet = useWallet();
  const { sendText } = useDM();
  const requester = useAuthor(message.pubkey);
  const mine = message.pubkey === viewer;
  const member = split.members.includes(viewer);
  const paid = useMemo(() => paidMembers(conversation.messages, message, split), [conversation.messages, message, split]);
  const attemptKey = `nostr-buzz:split-pay:${viewer}:${message.id}`;
  const [, refresh] = useState(0);
  const attempt = member ? readAttempt(attemptKey) : null;
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  const submitting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const address = lnurlOf(requester.data?.metadata);
  const rows = all ? split.members : split.members.slice(0, FOLDED);
  const progress = split.members.length ? paid.size / split.members.length : 0;

  async function pay() {
    if (submitting.current || paid.has(viewer) || !address) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    const submit = async () => {
      if (readAttempt(attemptKey)) throw new Error(t('Check the previous payment in your wallet.'));
      const backend = await wallet.connect();
      const signal = AbortSignal.timeout(30_000);
      const lnurl = await fetchLnurlPay(address, signal);
      const comment = split.note && lnurl.commentAllowed >= Array.from(split.note).length ? split.note : undefined;
      const invoice = await fetchZapInvoice(lnurl, undefined, split.share * 1000, comment, signal);
      const terms = decodeMainnetInvoice(invoice);
      // Their wallet must ask for exactly the share, nothing more.
      if (terms.msats !== split.share * 1000) throw new Error(t('Their wallet asked for a different amount.'));
      localStorage.setItem(attemptKey, 'pending');
      let proof: string | undefined;
      try {
        const result = await payInvoiceWithNote(backend, invoice, split.note);
        if (!result.pending) {
          proof = verifiedPreimage(result.preimage, terms.paymentHash);
          localStorage.setItem(attemptKey, 'completed');
        }
      } catch (reason) {
        const definite = reason instanceof NwcPaymentRejectedError || (reason instanceof Error && /insufficient|not enough|sats stay in your wallet|not authorized|permission denied|user rejected|quota exceeded|invoice has expired/i.test(reason.message));
        if (definite && !alreadyPaid(reason)) localStorage.removeItem(attemptKey);
        throw reason;
      }
      // The invoice and its preimage let everyone in the chat see the share was paid.
      if (proof) await sendText(conversation.id, splitPaidText(message.id, invoice, proof), { noWait: true }).catch(() => undefined);
      if (mounted.current) setConfirm(false);
    };
    try {
      if (navigator.locks) await navigator.locks.request(attemptKey, submit);
      else await submit();
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : t('The payment failed.'));
    } finally {
      submitting.current = false;
      if (mounted.current) { refresh((n) => n + 1); setBusy(false); }
    }
  }

  const markPaid = (pubkey: string) => {
    void sendText(conversation.id, splitMarkText(message.id, pubkey), { noWait: true }).catch(() => undefined);
  };

  return (
    <div className="grid min-w-[min(15rem,64vw)] gap-2 py-1">
      <div className="flex items-center gap-2 text-xs font-semibold"><ReceiptText className="size-4" aria-hidden="true" />{t('Split bill')}</div>
      <strong className="text-xl tabular-nums">{tf('{n} sats each', { n: split.share.toLocaleString() })}</strong>
      {split.note && <p dir="auto" className="text-sm wrap-anywhere">{split.note}</p>}
      <p className="text-xs opacity-80">
        {tf('{paid} of {n} paid · {total} sats in all', { paid: paid.size, n: split.members.length, total: split.total.toLocaleString() })}
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-current/15" aria-hidden="true">
        <div className="h-full rounded-full bg-current motion-safe:transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
      </div>
      <ul className="grid gap-1.5" aria-label={t('Members')}>
        {rows.map((pubkey) => {
          const done = paid.has(pubkey);
          return (
            <li key={pubkey} className="flex min-w-0 items-center gap-2 text-sm">
              <UserAvatar pubkey={pubkey} className="size-6 text-[10px]" />
              <AuthorName pubkey={pubkey} className="min-w-0 flex-1 truncate" />
              {done ? (
                <span className="flex shrink-0 items-center gap-1 text-xs font-medium"><Check className="size-3.5" aria-hidden="true" />{t('Paid')}</span>
              ) : mine ? (
                <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={() => markPaid(pubkey)}>{t('Mark paid')}</Button>
              ) : (
                <span className="flex shrink-0 items-center gap-1 text-xs opacity-70"><Clock3 className="size-3.5" aria-hidden="true" />{t('Waiting')}</span>
              )}
            </li>
          );
        })}
      </ul>
      {split.members.length > FOLDED && (
        <Button variant="link" size="sm" className="h-auto justify-start p-0 text-xs text-current" onClick={() => setAll(!all)}>
          {all ? t('Show less') : tf('Show all {n}', { n: split.members.length })}
        </Button>
      )}
      {member && !mine && !paid.has(viewer) && (
        attempt === 'completed' ? (
          <span role="status" className="flex items-center gap-1 text-xs"><Check className="size-4" aria-hidden="true" />{t('You paid your share')}</span>
        ) : attempt === 'pending' ? (
          <span role="status" className="flex items-center gap-1 text-xs"><Clock3 className="size-3.5" aria-hidden="true" />{t('Payment pending')}</span>
        ) : !address ? (
          !requester.isLoading && <p className="text-xs opacity-80">{t('They have no lightning address yet.')}</p>
        ) : wallet.configured ? (
          <Button size="sm" onClick={() => { setError(''); setConfirm(true); }}>{tf('Pay {n} sats', { n: split.share.toLocaleString() })}</Button>
        ) : (
          <Button asChild size="sm"><Link to="/wallet">{t('Open wallet')}</Link></Button>
        )
      )}
      {error && !confirm && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {confirm && (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) setConfirm(false); }}>
          <DialogContent className="sm:max-w-sm" showCloseButton={!busy} aria-describedby={undefined}>
            <DialogHeader><DialogTitle>{t('Pay your share')}</DialogTitle></DialogHeader>
            <DialogBody className="space-y-3">
              <p className="text-3xl font-bold tabular-nums">{tf('{n} sats', { n: split.share.toLocaleString() })}</p>
              <p className="flex items-center gap-2 text-sm">
                <UserAvatar pubkey={message.pubkey} className="size-6 text-[10px]" />
                <span className="min-w-0 truncate">{t('To')} <AuthorName pubkey={message.pubkey} className="font-semibold" /></span>
              </p>
              {split.note && <p dir="auto" className="wrap-anywhere text-muted-foreground">{split.note}</p>}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </DialogBody>
            <DialogFooter>
              <Button disabled={busy} onClick={() => void pay()}>
                {busy ? t('Paying…') : t('Confirm payment')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
