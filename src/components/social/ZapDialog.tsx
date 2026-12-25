import { collectSupporterBadge } from '@/hooks/useBomb';
import { SUPPORT_RECIPIENT } from '@/lib/social/supporters';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Loader2, MessageSquareText, Nut, Wallet, Zap } from 'lucide-react';
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { boxOf, playEffect, warmEffects } from '@/components/buzz/effects/load';
import { UserAvatar } from '@/components/chat/UserAvatar';
import { SplitZapDialog } from '@/components/social/SplitZapDialog';
import { ZapTierMark, ZapTierPicker } from '@/components/social/ZapTierPicker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SatsInput } from '@/components/wallet/SatsInput';
import { invoiceError } from '@/lib/wallet/paymentRequest';
import { wholeSats } from '@/lib/wallet/amount';
import { Input } from '@/components/ui/input';
import { estimatePaymentFee } from '@/lib/wallet/fees';
import { PaymentEstimate } from '@/components/wallet/PaymentEstimate';
import { PaymentQRCode } from '@/components/wallet/PaymentQRCode';
import { useAppContext } from '@/hooks/useAppContext';
import { useAuthor } from '@/hooks/useAuthor';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCashuEngine, useNutzapTarget } from '@/hooks/useCashu';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useToast } from '@/hooks/useToast';
import { refreshGoal } from '@/hooks/useGoals';
import { useInvoiceExpired, useWalletInvoiceStatus } from '@/hooks/useWalletInvoiceStatus';
import { useWallet } from '@/hooks/useWallet';
import { signedProfileUrl } from '@/hooks/useZapIssuers';
import { nowSeconds } from '@/lib/dm/nip17';
import { displayName } from '@/lib/format';
import { EMOJI_PACK_KIND } from '@/lib/social/notificationTarget';
import { ARTICLE_KIND } from '@/lib/social/articles';
import { ZAP_GOAL } from '@/lib/social/goals';
import { signInteraction } from '@/lib/social/signInteraction';
import { hasZapSplits } from '@/lib/social/zapSplits';
import { parseSocialZapReceipt } from '@/lib/social/zapNotification';
import { NwcMetadataRejectedError } from '@/lib/wallet/nwc';
import { alreadyPaid, noteFeedback, payInvoiceWithNote, type PaymentNote } from '@/lib/wallet/paymentNotes';
import { fetchLnurlPay, fetchZapInvoice, isLocalWalletAddress, lnurlOf, payWithWebLN, requireLocalSparkRoute } from '@/lib/zap';
import { zapRequestRelays, zapTemplate } from '@/lib/zapRequest';
import { SUBSCRIBE_KIND } from '@/lib/social/subscriptions';
import { isTierMessage, type ZapTier, zapPower, zapTier } from '@/lib/zapTiers';

import { locale, t, tf } from '@/lib/i18n';
import { NOTE } from '@/lib/social/notes';
import { POLL } from '@/lib/social/polls';
/** The amount picked when the dialog opens without one. */
const DEFAULT_SATS = 1000;

type Prepared = { invoice: string; sats: number; note: PaymentNote; issuer?: string; omitWalletMetadata?: boolean };
type Step = { name: 'amount' } | { name: 'working' }
  | ({ name: 'review'; fee?: number } & Prepared)
  | ({ name: 'invoice'; issue?: string; retry?: boolean } & Prepared)
  | { name: 'done'; sats: number; pending?: boolean; payment?: Prepared; alreadyPaid?: boolean; feedback?: string; sharingFeedback?: string };

interface ZapDialogProps {
  pubkey: string;
  publicLightningAddress?: string;
  onChoosePlainPayment?: (sats: number) => void;
  initialSats?: number;
  /** The message the window opens with (a ready zap's own one goes with no amount given). */
  initialMessage?: string;
  event?: NostrEvent;
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Called once a payment is confirmed (not while it may still be in flight). */
  onPaid?: (sats: number) => void;
}

/** A new recipient or account starts with an empty draft. A post that shares its zaps is split. */
export function ZapDialog(props: ZapDialogProps) {
  const { user } = useCurrentUser();
  if (!props.open) return null;
  if (props.event && !props.publicLightningAddress && hasZapSplits(props.event)) {
    return <SplitZapDialog key={JSON.stringify([user?.pubkey, props.event.id])} event={props.event} onOpenChange={props.onOpenChange} />;
  }
  return <OpenZapDialog key={JSON.stringify([user?.pubkey, props.pubkey, props.publicLightningAddress, props.event?.id])} {...props} user={user} />;
}

function OpenZapDialog({ pubkey, publicLightningAddress, initialSats, initialMessage, event, open, onOpenChange, onChoosePlainPayment, onPaid, user }: ZapDialogProps & Pick<ReturnType<typeof useCurrentUser>, 'user'>) {
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const discovery = useDiscoveryRelays();
  const author = useAuthor(pubkey);
  const { toast } = useToast();
  const wallet = useWallet();
  const queryClient = useQueryClient();
  const [sats, setSats] = useState(initialSats ?? DEFAULT_SATS);
  const [custom, setCustom] = useState(initialSats && !zapTier(initialSats) ? String(initialSats) : '');
  // A ready zap writes its own message (`auto`); one the person typed belongs to the place it was written for.
  const [draft, setDraft] = useState(() => ({ audience: '', text: initialMessage ?? (initialSats === undefined ? zapTier(DEFAULT_SATS)?.message ?? '' : ''), auto: true }));
  const [step, setStep] = useState<Step>({ name: 'amount' });
  const name = publicLightningAddress ?? displayName(pubkey, author.data?.metadata);
  // A subscription's payment is its price, with nothing else to choose.
  const fixed = event?.kind === SUBSCRIBE_KIND;
  const amount = fixed ? initialSats ?? 0 : custom ? wholeSats(custom) : sats;
  // A stream's receipts also go to its own relays, where its chat shows them.
  const relays = useMemo(() => zapRequestRelays(event, config.relayMetadata.relays.filter((relay) => relay.write).map((relay) => relay.url), discovery),
    [config.relayMetadata.relays, discovery, event]);

  const lnurl = useMemo(() => publicLightningAddress ? lnurlOf({ lud16: publicLightningAddress }) : signedProfileUrl(author.data?.event, pubkey), [publicLightningAddress, author.data?.event, pubkey]);
  const descriptor = useQuery({
    queryKey: ['lnurl-pay', lnurl],
    queryFn: ({ signal }) => fetchLnurlPay(lnurl!, AbortSignal.any([signal, AbortSignal.timeout(10_000)])),
    enabled: !!lnurl && !!user,
    staleTime: 60_000,
    retry: false,
  });
  const pay = publicLightningAddress && !descriptor.data?.allowsNostr ? undefined : descriptor.data;
  const delivery = pay?.allowsNostr ? 'zap' : pay?.commentAllowed ? 'comment' : 'local';
  const audience = JSON.stringify([lnurl, pay?.callback, delivery]);
  const comment = draft.auto || draft.audience === audience ? draft.text : '';
  const pick = (tier: ZapTier) => {
    setSats(tier.sats);
    setCustom('');
    // Its message, unless the person wrote their own.
    if (draft.auto || !comment.trim() || isTierMessage(comment)) setDraft({ audience, text: tier.message, auto: true });
  };
  const noteLabel = delivery === 'zap' ? t('Public zap message') : delivery === 'comment' ? t('Comment to recipient') : t('Private history note');
  const active = useRef<AbortController | null>(null);
  const [openingKind] = useState(wallet.configured);
  const openingWallet = useRef(wallet.backend);
  useLayoutEffect(() => {
    // Unlocking may supply the first backend. A replacement needs a fresh draft.
    if (wallet.configured !== openingKind || (openingWallet.current && openingWallet.current !== wallet.backend)) {
      active.current?.abort();
      onOpenChange(false);
    } else openingWallet.current = wallet.backend;
  }, [wallet.configured, wallet.backend, openingKind, onOpenChange]);
  useLayoutEffect(() => () => active.current?.abort(), []);

  const close = (value: boolean) => {
    if (!active.current) onOpenChange(value);
  };

  // Ecash (a nutzap), when they take it at a mint this account holds sats at.
  const nut = useNutzapTarget(user && user.pubkey !== pubkey && !publicLightningAddress && !fixed ? pubkey : undefined);
  const { run: runCashu } = useCashuEngine();
  const sendEcash = async () => {
    const info = nut.info;
    if (active.current || !user || !info || !(amount > 0)) return;
    const controller = new AbortController();
    active.current = controller;
    setStep({ name: 'working' });
    try {
      const result = await runCashu((engine, ctx) => engine.nutzap(ctx, {
        recipient: pubkey,
        info,
        amount,
        // A nutzap is public: only a message meant to be public goes with it.
        comment: delivery === 'zap' ? comment.trim() : '',
        target: event && event.pubkey === pubkey ? event : undefined,
        relays,
      }));
      if (!controller.signal.aborted) setStep({ name: 'done', sats: amount, feedback: result.delivered ? undefined : t('Sent when the relays answer.') });
    } catch (error) {
      if (controller.signal.aborted) return;
      setStep({ name: 'amount' });
      toast({ title: t('Could not send ecash'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      active.current = null;
    }
  };

  const zap = async (prepared?: Prepared) => {
    if (active.current || !user || !pay || !(amount > 0)) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setStep({ name: 'working' });
    try {
      let payment = prepared;
      if (payment && invoiceError(payment.invoice)) throw new Error(t('Invoice expired'));
      if (!payment) {
        const msats = amount * 1000;
        if (!Number.isSafeInteger(msats) || msats < pay.minSendable || msats > pay.maxSendable) {
          throw new Error(tf('Choose between {min} and {max} sats.', { min: Math.ceil(pay.minSendable / 1000), max: Math.floor(pay.maxSendable / 1000) }));
        }
        const text = comment.trim() && (delivery !== 'local' || wallet.configured) ? comment : '';
        const request = pay.allowsNostr
          ? await signInteraction(user, zapTemplate(pubkey, event, msats, text, relays))
          : undefined;
        signal.throwIfAborted();
        const invoice = await fetchZapInvoice(pay, request, msats, delivery === 'comment' ? text : undefined, signal);
        if (wallet.configured === 'spark') requireLocalSparkRoute(lnurl, invoice);
        const note: PaymentNote = request ? { comment: text, nostr: request }
          : pay.commentAllowed && text ? { comment: text } : text;
        payment = { invoice, sats: amount, note, issuer: pay.nostrPubkey };
      }
      signal.throwIfAborted();
      if (wallet.configured) {
        try {
          const backend = await wallet.connect();
          signal.throwIfAborted();
          if (openingWallet.current && openingWallet.current !== backend) throw new Error(t('The active wallet changed. Reopen this zap.'));
          if (!prepared) {
            const fee = await estimatePaymentFee(backend, payment.invoice);
            if (!signal.aborted) setStep({ ...payment, name: 'review', fee });
            return;
          }
          const result = await payInvoiceWithNote(backend, payment.invoice, payment.note, payment.omitWalletMetadata, { beforePay: () => signal.throwIfAborted() });
          if (signal.aborted) return;
          setStep({ name: 'done', sats: payment.sats, pending: result.pending, payment, feedback: noteFeedback(result.noteStatus), sharingFeedback: result.sharingFeedback });
          void queryClient.invalidateQueries({ queryKey: ['wallet'] });
        } catch (error) {
          if (signal.aborted) return;
          if (alreadyPaid(error)) setStep({ name: 'done', sats: payment.sats, alreadyPaid: true });
          else setStep({ ...payment, name: 'invoice', retry: true, omitWalletMetadata: payment.omitWalletMetadata || error instanceof NwcMetadataRejectedError,
            issue: error instanceof Error ? error.message : t('Your wallet could not pay.') });
        }
        return;
      }
      if (!prepared && window.webln) {
        setStep({ ...payment, name: 'review' });
        return;
      }
      try {
        const outcome = await payWithWebLN(payment.invoice, signal);
        if (outcome !== 'unavailable') {
          if (!signal.aborted) setStep({ name: 'done', sats: payment.sats, pending: outcome === 'pending', payment });
          return;
        }
      } catch (error) {
        if (signal.aborted) return;
        if (alreadyPaid(error)) setStep({ name: 'done', sats: payment.sats, alreadyPaid: true });
        else setStep({ name: 'invoice', ...payment, issue: error instanceof Error ? error.message : t('Your browser wallet could not pay.') });
        return;
      }
      setStep({ name: 'invoice', ...payment });
    } catch (error) {
      if (signal.aborted) return;
      setStep({ name: 'amount' });
      toast({ title: t('Could not zap'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      active.current = null;
    }
  };

  // Paying in another app: watch for the zap receipt so the dialog can say it worked.
  const watching = step.name === 'invoice' ? step : step.name === 'done' && step.pending ? step.payment : undefined;
  const invoice = watching?.invoice;
  const invoiceSats = watching?.sats ?? 0;
  const expired = useInvoiceExpired(step.name === 'review' ? step.invoice : invoice);
  const issuer = watching?.issuer;
  const requestId = typeof watching?.note === 'object' ? watching.note.nostr?.id : undefined;
  useWalletInvoiceStatus(wallet.backend ?? undefined, step.name === 'done' && step.pending ? invoice : undefined, 'outgoing', status => {
    if (step.name !== 'done' || !step.pending) return;
    if (status === 'completed') setStep({ ...step, pending: false });
    else {
      setStep({ name: 'amount' });
      toast({ title: t('The payment failed.'), variant: 'destructive' });
    }
    void queryClient.invalidateQueries({ queryKey: ['wallet'] });
  });
  useEffect(() => {
    if (!invoice || !issuer || !requestId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const filter = { kinds: [9735], authors: [issuer], '#p': [pubkey], since: nowSeconds() - 120 };
        for await (const message of nostr.req([filter], { signal: controller.signal, relays })) {
          if (controller.signal.aborted) return;
          if (message[0] !== 'EVENT') continue;
          if (!message[2].tags.some(([name, value]) => name === 'bolt11' && value?.toLowerCase() === invoice)) continue;
          const zap = parseSocialZapReceipt(message[2], pubkey, [issuer]);
          if (zap?.verified && zap.requestId === requestId && zap.sats === invoiceSats) {
            setStep({ name: 'done', sats: invoiceSats });
            break;
          }
        }
      } catch {
        // Closed or offline: the user can still close the dialog after paying.
      }
    })();
    return () => controller.abort();
  }, [invoice, invoiceSats, issuer, requestId, pubkey, nostr, relays]);

  // A payment that may still be in flight is not reported: it could yet fail.
  const paidSats = step.name === 'done' && !step.pending && !step.alreadyPaid ? step.sats : 0;
  const reportPaid = useEffectEvent((sats: number) => {
    if (event?.kind === ZAP_GOAL) refreshGoal(queryClient, event.id);
    // Support for nostr.buzz earns a badge: fetch it once the server has signed it.
    if (pubkey === SUPPORT_RECIPIENT && user) {
      collectSupporterBadge(user.pubkey, () => {
        void queryClient.invalidateQueries({ queryKey: ['supporter-badge', user.pubkey] });
        void queryClient.invalidateQueries({ queryKey: ['social', 'badges'] });
      });
    }
    onPaid?.(sats);
  });
  useEffect(() => {
    if (paidSats > 0) reportPaid(paidSats);
  }, [paidSats]);

  // A paid zap: lightning strikes its symbol (in 3D, where the device can).
  const mark = useRef<HTMLSpanElement>(null);
  const { settings } = useChatSettings();
  const struck = step.name === 'done' && !step.pending && !step.alreadyPaid ? step.sats : 0;
  const strike = useEffectEvent((sats: number) => {
    playEffect('zap', { outgoing: true, start: performance.now(), shake: settings.buzzShake, power: zapPower(sats), anchor: boxOf(mark.current) });
  });
  useEffect(() => {
    if (struck > 0) strike(struck);
  }, [struck]);
  useEffect(() => warmEffects(), []);

  // A confirmed zap with nothing left to read closes by itself once the lightning has struck.
  const settled = step.name === 'done' && !step.pending && !step.alreadyPaid && !step.feedback && !step.sharingFeedback;
  const dismiss = useEffectEvent(() => onOpenChange(false));
  useEffect(() => {
    if (!settled) return;
    const timer = setTimeout(dismiss, 2500);
    return () => clearTimeout(timer);
  }, [settled]);

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: t('Invoice copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="zap-dialog sm:max-w-sm" showCloseButton={step.name !== 'working'}
        onTouchStartCapture={e => { if (active.current) e.stopPropagation(); }}>
        <DialogHeader className="zap-recipient items-center text-center sm:text-center">
          {publicLightningAddress ? <ZapTierMark className="size-14 rounded-[18px]" iconClassName="size-7" /> : (
            <span className="relative">
              <UserAvatar pubkey={pubkey} className="size-14" />
              <span aria-hidden="true" className="absolute -end-1 -bottom-1 flex size-6 items-center justify-center rounded-full bg-amber-400 ring-2 ring-background">
                <Zap className="size-3.5 fill-stone-950 text-stone-950" />
              </span>
            </span>
          )}
          <DialogTitle className="flex max-w-full min-w-0 items-center justify-center gap-1.5 font-display text-xl">
            <span className="shrink-0 whitespace-nowrap">{t('Zap')}</span>
            <bdi dir="auto" title={name} className="min-w-0 truncate">{name}</bdi>
          </DialogTitle>
          <DialogDescription>{wallet.configured === 'spark' && isLocalWalletAddress(lnurl) && step.name !== 'invoice'
            ? t('No fee') : event?.kind === EMOJI_PACK_KIND ? t('Send sats for this emoji pack.')
            : event?.kind === ARTICLE_KIND ? t('Send sats for this article.') : event?.kind === ZAP_GOAL ? t('Send sats towards this goal.')
            : fixed ? t('One month of your subscription.')
            : event ? t('Send sats for this post.') : t('Send sats with Lightning.')}</DialogDescription>
        </DialogHeader>

        {(step.name === 'amount' || step.name === 'working') && (
          <ScrollArea asChild className="zap-scroll-frame" media="(width < 40rem), (pointer: coarse) and (orientation: landscape) and (height < 32rem)">
            <div className="zap-form">
              <DialogBody>
                <fieldset className="min-w-0 space-y-4" disabled={step.name === 'working'}>
                  {publicLightningAddress && <p className="text-sm text-muted-foreground">{t('Your profile, amount and zap message may appear on the supporters list.')}</p>}
                  {fixed ? (
                    <p className="text-center font-display text-3xl font-bold tabular-nums">
                      {amount.toLocaleString(locale())} <span className="text-base font-medium text-muted-foreground">{t('sats')}</span>
                    </p>
                  ) : <ZapTierPicker selected={custom ? undefined : sats} onPick={pick} />}
                  {!fixed && <div className="relative">
                    <Zap aria-hidden="true" className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 fill-amber-400 text-amber-500" />
                    <SatsInput
                      inputMode="numeric"
                      placeholder={t('Other amount (sats)')}
                      aria-label={t('Other amount in sats')}
                      className="h-11 rounded-xl ps-10 pe-14 tabular-nums"
                      value={custom}
                      onValueChange={setCustom}
                    />
                    {custom && <span aria-hidden="true" className="pointer-events-none absolute end-3.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{t('sats')}</span>}
                  </div>}
                  {pay && !fixed && (delivery !== 'local' || wallet.configured) && (
                    <div className="space-y-1">
                      <div className="relative">
                        <MessageSquareText aria-hidden="true" className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                        <Input placeholder={delivery === 'zap' ? t('Public zap message (optional)') : delivery === 'comment' ? t('Comment to recipient (optional)') : t('Private history note (optional)')} aria-label={noteLabel} aria-describedby="zap-message-help"
                          className="h-11 rounded-xl ps-10" maxLength={140} value={comment} dir="auto" onChange={e => setDraft({ audience, text: e.target.value, auto: false })} />
                      </div>
                      <p id="zap-message-help" className="text-xs text-muted-foreground">{delivery === 'zap' ? t('Your signed message can appear in the public zap receipt.')
                        : delivery === 'comment' ? tf('Shared with the recipient’s wallet. Up to {n} characters.', { n: pay.commentAllowed })
                        : t('This recipient doesn’t accept comments. Your note stays in your wallet history on this device.')}
                        {wallet.configured && delivery !== 'local' && t(' Your wallet may also keep it for apps with access to your payment history.')}</p>
                    </div>
                  )}
                  {pay && delivery === 'local' && !wallet.configured && <p className="text-xs text-muted-foreground">{t('This recipient doesn’t accept comments.')}</p>}
                  {publicLightningAddress && descriptor.data && !pay && <p role="alert">{t('This wallet cannot accept public zaps right now.')}</p>}
                  {fixed && pay && !pay.allowsNostr && <p role="alert" className="text-sm">{t('Their wallet can’t take subscriptions.')}</p>}
                  {descriptor.isError && (
                    <div role="alert" className="space-y-1 text-sm">
                      <p>{descriptor.error.message}</p>
                      <Button variant="outline" onClick={() => void descriptor.refetch()}>{t('Retry wallet lookup')}</Button>
                    </div>
                  )}
                  {settings.quickZap && (event?.kind === NOTE || event?.kind === POLL) && (
                    <p className="text-center text-xs text-muted-foreground">
                      {tf('Tip: press and hold ⚡ on a post to send {sats} sats at once.', { sats: settings.quickZapSats.toLocaleString(locale()) })}
                    </p>
                  )}
                </fieldset>
              </DialogBody>
              <DialogFooter className={onChoosePlainPayment || nut.info ? 'flex-col sm:flex-col' : undefined}>
                <Button className="h-11 w-full rounded-xl" disabled={!user || !pay || !(amount > 0) || step.name === 'working' || (fixed && !pay.allowsNostr)} onClick={() => void zap()}>
                  {step.name === 'working' || (!!user && descriptor.isLoading) ? <Loader2 className="motion-safe:animate-spin" /> : <Zap />}
                  {!user ? t('Log in to zap') : descriptor.isLoading ? t('Finding wallet…') : (wallet.configured || window.webln) ? t('Review payment') : `${t('Zap')} ${amount > 0 ? amount.toLocaleString(locale()) : ''} ${t('sats')}`}
                </Button>
                {nut.info && step.name === 'amount' && (
                  <Button variant="outline" className="h-11 w-full rounded-xl" disabled={!(amount > 0) || amount > nut.available}
                    title={amount > nut.available ? tf('Up to {sats} sats in ecash', { sats: nut.available.toLocaleString(locale()) }) : undefined}
                    onClick={() => void sendEcash()}>
                    <Nut /> {t('Send as ecash')}
                  </Button>
                )}
                {onChoosePlainPayment && step.name === 'amount' && <Button variant="ghost" onClick={() => onChoosePlainPayment(amount)}>
                  {t('Pay without showing my Nostr profile')}
                </Button>}
              </DialogFooter>
            </div>
          </ScrollArea>
        )}

        {(step.name === 'invoice' || step.name === 'review') && expired && <>
          <DialogBody><p role="status">{t('Invoice expired')}</p></DialogBody>
          <DialogFooter><Button onClick={() => setStep({ name: 'amount' })}>{t('New invoice')}</Button></DialogFooter>
        </>}
        {step.name === 'review' && !expired && <>
          <DialogBody><PaymentEstimate sats={step.sats} fee={step.fee} /></DialogBody>
          <DialogFooter><Button variant="outline" onClick={() => setStep({ name: 'amount' })}>{t('Back')}</Button><Button onClick={() => void zap(step)}>{tf('Zap {sats} sats', { sats: step.sats.toLocaleString(locale()) })}</Button></DialogFooter>
        </>}
        {step.name === 'invoice' && !expired && (
          <>
            <DialogBody className="flex flex-col items-center gap-4">
              {step.issue && <p role="alert" className="text-sm text-destructive">{step.issue}</p>}
              {step.retry && <Button variant="outline" className="w-full" onClick={() => void zap(step)}>
                {step.omitWalletMetadata ? t('Pay without wallet metadata') : t('Retry with connected wallet')}
              </Button>}
              <PaymentQRCode invoice={step.invoice} />
              <p className="text-center text-sm text-muted-foreground">
                {tf('Pay {sats} sats with a Lightning wallet.', { sats: step.sats.toLocaleString(locale()) })}{step.retry && step.note && t(' Payments made elsewhere do not save a history note here.')}
              </p>
            </DialogBody>
            <DialogFooter className="flex-row">
              <Button asChild className="h-11 flex-1 rounded-xl">
                <a href={`lightning:${step.invoice}`}>
                  <Wallet /> {t('Open wallet')}
                </a>
              </Button>
              <Button variant="outline" className="h-11 rounded-xl" onClick={() => void copy(step.invoice)}>
                <Copy /> {t('Copy')}
              </Button>
            </DialogFooter>
          </>
        )}

        {step.name === 'done' && (
          <>
            <DialogBody className="flex flex-col items-center gap-3 py-4 text-center">
              <ZapTierMark ref={mark} live={!step.pending} sats={step.sats} className="size-16 rounded-[20px] motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:spin-in-6 duration-500" iconClassName="size-8" />
              <p className="font-display text-lg font-bold">{step.alreadyPaid ? t('Invoice already paid') : `${step.pending ? t('Sending') : t('Zapped')} ${tf('{sats} sats', { sats: step.sats.toLocaleString(locale()) })}`}</p>
              {step.pending && <p className="text-sm text-muted-foreground">{t('Check wallet history for confirmation before sending again.')}</p>}
              {step.feedback && <p className="text-sm text-muted-foreground">{step.feedback}</p>}
              {step.sharingFeedback && <p className="text-sm text-muted-foreground">{step.sharingFeedback}</p>}
            </DialogBody>
            <DialogFooter className="items-center sm:justify-center">
              <Button variant="outline" className="rounded-full" onClick={() => close(false)}>
                {t('Done')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
