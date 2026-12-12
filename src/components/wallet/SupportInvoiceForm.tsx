import type { NostrEvent } from '@nostrify/nostrify';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogBody, DialogFooter } from '@/components/ui/dialog';
import { SatsInput } from '@/components/wallet/SatsInput';
import { wholeSats } from '@/lib/wallet/amount';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { t, tf } from '@/lib/i18n';
import { SUPPORT_ADDRESS } from '@/lib/social/supporters';
import { decodeMainnetInvoice } from '@/lib/wallet/bolt11';
import { fetchLnurlPay, fetchZapInvoice } from '@/lib/zap';

export interface SupportInvoice {
  invoice: string;
  sats: number;
  expiresAt: number;
  comment?: { text: string; public: boolean };
}

interface SupportInvoiceFormProps {
  lnurl: string;
  external?: boolean;
  initialAmount?: string;
  onChooseZap?: (amount: string) => void;
  signZap?: (msats: number, comment: string) => Promise<NostrEvent>;
  onInvoice: (result: SupportInvoice) => void;
}

/** Only used for the support address. Creating an invoice never invokes a payment wallet. */
export function SupportInvoiceForm({ lnurl, external, initialAmount = '', onChooseZap, signZap, onInvoice }: SupportInvoiceFormProps) {
  const id = useId();
  const [amount, setAmount] = useState(initialAmount);
  const [draft, setDraft] = useState({ audience: '', text: '' });
  const [showProfile, setShowProfile] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), []);

  const descriptor = useQuery({
    queryKey: ['lnurl-pay', lnurl],
    queryFn: ({ signal }) => fetchLnurlPay(lnurl, AbortSignal.any([signal, AbortSignal.timeout(15_000)])),
    staleTime: 60_000,
    retry: false,
  });
  const pay = descriptor.data;
  const callbackUrl = pay && new URL(pay.callback);
  const publicComments = callbackUrl?.pathname.endsWith('~public/callback') === true
    || callbackUrl?.searchParams.get('public_comments') === '1';
  const canSign = !!signZap && !!pay?.allowsNostr && !!pay.nostrPubkey;
  const signed = canSign && showProfile;
  const acceptsComment = signed || (!!pay?.commentAllowed && (publicComments || !external));
  const audience = JSON.stringify([pay?.callback, signed]);
  const comment = acceptsComment && draft.audience === audience ? draft.text : '';
  const sats = wholeSats(amount, Number.MAX_SAFE_INTEGER);
  const validAmount = sats > 0
    && !!pay && sats * 1000 >= pay.minSendable && sats * 1000 <= pay.maxSendable;

  async function create() {
    if (!pay || !validAmount || descriptor.isError || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      // Use the exact descriptor shown with this draft. Cached legacy callbacks
      // retain their original metadata and recipient-only comment contract.
      const callback = new URL(pay.callback);
      if (publicComments && !signed) callback.searchParams.set('share_comment', '1');
      const text = comment.trim();
      const request = signed ? await signZap(sats * 1000, text) : undefined;
      controller.signal.throwIfAborted();
      const raw = await fetchZapInvoice({ ...pay, callback: callback.href }, request, sats * 1000, text, controller.signal);
      controller.signal.throwIfAborted();
      let terms: ReturnType<typeof decodeMainnetInvoice>;
      try {
        terms = decodeMainnetInvoice(raw);
      } catch {
        throw new Error(t("Their wallet didn't send a valid invoice."));
      }
      if (terms.expiresAt <= Date.now() / 1000) throw new Error(t('Invoice expired'));
      onInvoice({ invoice: terms.invoice, sats, expiresAt: terms.expiresAt, comment: text ? { text, public: publicComments || signed } : undefined });
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : t('Could not get an invoice.'));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <form className="contents" onSubmit={event => { event.preventDefault(); void create(); }}>
    <DialogBody className="space-y-3">
      <p className="text-sm font-semibold"><bdi dir="ltr">{SUPPORT_ADDRESS}</bdi></p>
      {canSign && <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
        <Checkbox checked={showProfile} disabled={busy} onCheckedChange={checked => {
          setShowProfile(checked === true);
          setDraft({ audience: '', text: '' });
          setError('');
        }} />{t('Show my Nostr profile')}
      </label>}
      <p className="text-sm text-muted-foreground">{signed
        ? t('Your profile, amount and zap message may appear on the supporters list.')
        : t('Your payment amount may appear as Anonymous on the supporters list.')}</p>
      {onChooseZap && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => onChooseZap(validAmount ? String(sats) : '')}>{t('Send a public zap')}</Button>}
      <div className="space-y-1">
        <label htmlFor={id + '-amount'} className="text-sm font-medium">{t('Amount in sats')}</label>
        <SatsInput maximum={Number.MAX_SAFE_INTEGER} id={id + '-amount'} dir="ltr" inputMode="numeric" value={amount} disabled={busy}
          aria-describedby={pay ? id + '-range' : undefined} onValueChange={setAmount} />
        {pay && <p id={id + '-range'} className="text-xs text-muted-foreground">
          {tf('Choose between {min} and {max} sats.', { min: Math.ceil(pay.minSendable / 1000), max: Math.floor(pay.maxSendable / 1000) })}
        </p>}
      </div>
      {acceptsComment && <div className="space-y-1">
        <label htmlFor={id + '-comment'} className="text-sm font-medium">
          {signed ? t('Public zap message (optional)') : publicComments ? t('Public comment (optional)') : t('Comment to recipient (optional)')}
        </label>
        <Input id={id + '-comment'} dir="auto" value={comment} disabled={busy} maxLength={signed ? 140 : undefined} aria-describedby={id + '-visibility'}
          onChange={e => setDraft({ audience, text: e.target.value })} />
        <p id={id + '-visibility'} className="text-xs text-muted-foreground">{signed ? t('Your signed message can appear in the public zap receipt.') : publicComments
          ? t('Requesting the invoice shares this comment. It may appear publicly on the supporters list after payment.')
          : tf('Shared with the recipient’s wallet. Up to {n} characters.', { n: pay.commentAllowed })}</p>
      </div>}
      {descriptor.isPending && <Skeleton className="h-10 w-full" role="status" aria-label={t('Loading')} />}
      {descriptor.isError && <div role="alert" className="space-y-2 text-sm">
        <p>{descriptor.error.message}</p><Button type="button" variant="outline" onClick={() => void descriptor.refetch()}>{t('Retry wallet lookup')}</Button>
      </div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </DialogBody>
    <DialogFooter>
      <Button type="submit" className="h-11 w-full rounded-full" disabled={!validAmount || busy || descriptor.isError}>
        {busy && <Loader2 className="motion-safe:animate-spin" />}{external ? t('Create invoice') : t('Continue')}
      </Button>
    </DialogFooter>
  </form>;
}
