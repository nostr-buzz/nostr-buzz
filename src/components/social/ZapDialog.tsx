import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Loader2, Nut, Wallet, Zap } from 'lucide-react';
import { makeZapRequest } from 'nostr-tools/nip57';
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { SplitZapDialog } from '@/components/social/SplitZapDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { PaymentQRCode } from '@/components/wallet/PaymentQRCode';
import { useAppContext } from '@/hooks/useAppContext';
import { useAuthor } from '@/hooks/useAuthor';
import { useCashuEngine, useNutzapTarget } from '@/hooks/useCashu';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useToast } from '@/hooks/useToast';
import { useWallet } from '@/hooks/useWallet';
import { signedProfileUrl } from '@/hooks/useZapIssuers';
import { nowSeconds } from '@/lib/dm/nip17';
import { uniqueRelays } from '@/lib/dm/relays';
import { parseEmojiPackAddress } from '@/lib/customEmoji';
import { displayName } from '@/lib/format';
import { EMOJI_PACK_KIND } from '@/lib/social/notificationTarget';
import { ARTICLE_KIND, addressableCoordinate, parseArticle } from '@/lib/social/articles';
import { LIVE_EVENT, parseLiveStream } from '@/lib/social/live';
import { signInteraction } from '@/lib/social/signInteraction';
import { hasZapSplits } from '@/lib/social/zapSplits';
import { parseSocialZapReceipt } from '@/lib/social/zapNotification';
import { cn } from '@/lib/utils';
import { NwcMetadataRejectedError } from '@/lib/wallet/nwc';
import { alreadyPaid, noteFeedback, payInvoiceWithNote, uncertainPayment, type PaymentNote } from '@/lib/wallet/paymentNotes';
import { ZAP_PRESETS, fetchLnurlPay, fetchZapInvoice, isLocalWalletAddress, lnurlOf, payWithWebLN, requireLocalSparkRoute } from '@/lib/zap';

import { t, tf } from '@/lib/i18n';
const PRESETS: readonly number[] = ZAP_PRESETS;

type Prepared = { invoice: string; sats: number; note: PaymentNote; issuer?: string; omitWalletMetadata?: boolean };
type Step = { name: 'amount' } | { name: 'working' }
  | ({ name: 'invoice'; issue?: string; retry?: boolean } & Prepared)
  | { name: 'done'; sats: number; pending?: boolean; alreadyPaid?: boolean; feedback?: string; sharingFeedback?: string };

interface ZapDialogProps {
  pubkey: string;
  publicLightningAddress?: string;
  onChoosePlainPayment?: (sats: number) => void;
  initialSats?: number;
  event?: NostrEvent;
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Called once a payment is confirmed (not while it may still be in flight). */
  onPaid?: (sats: number) => void;
}

/** A zap on an event goes to its author, or, on a live stream, to the host it names (often signed by a streaming service). */
function zapsGoTo(event: NostrEvent, pubkey: string): boolean {
  return event.pubkey === pubkey || (event.kind === LIVE_EVENT && parseLiveStream(event)?.host === pubkey);
}

function zapTemplate(pubkey: string, event: NostrEvent | undefined, amount: number, comment: string, relays: string[]) {
  if (event && !zapsGoTo(event, pubkey)) throw new Error(t('The payment recipient and event author differ.'));
  if (!event || (event.kind !== ARTICLE_KIND && event.kind !== EMOJI_PACK_KIND && event.kind !== LIVE_EVENT)) {
    return makeZapRequest(event ? { event, amount, comment, relays } : { pubkey, amount, comment, relays });
  }
  // The first d tag defines the coordinate, including when its value is empty.
  const identifier = event.tags.find(([name]) => name === 'd')?.[1];
  const coordinate = identifier === undefined ? undefined : addressableCoordinate({ event, identifier });
  if (event.kind === ARTICLE_KIND && !parseArticle(event)) throw new Error(t('This article has an invalid address.'));
  if (event.kind === LIVE_EVENT && coordinate === undefined) throw new Error(t('This stream has an invalid address.'));
  if (coordinate === undefined || (event.kind === EMOJI_PACK_KIND && !parseEmojiPackAddress(coordinate))) {
    throw new Error(t('This emoji pack has an invalid address.'));
  }
  const request = makeZapRequest({ pubkey, amount, comment, relays });
  request.tags.push(['e', event.id], ['a', coordinate], ['k', String(event.kind)]);
  return request;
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

function OpenZapDialog({ pubkey, publicLightningAddress, initialSats, event, open, onOpenChange, onChoosePlainPayment, onPaid, user }: ZapDialogProps & Pick<ReturnType<typeof useCurrentUser>, 'user'>) {
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const discovery = useDiscoveryRelays();
  const author = useAuthor(pubkey);
  const { toast } = useToast();
  const wallet = useWallet();
  const queryClient = useQueryClient();
  const [sats, setSats] = useState(initialSats ?? 1000);
  const [custom, setCustom] = useState(initialSats && !PRESETS.includes(initialSats) ? String(initialSats) : '');
  const [draft, setDraft] = useState({ audience: '', text: '' });
  const [step, setStep] = useState<Step>({ name: 'amount' });
  const name = publicLightningAddress ?? displayName(pubkey, author.data?.metadata);
  const amount = custom ? Math.floor(Number(custom)) : sats;
  // A stream's receipts also go to its own relays, where its chat shows them.
  const relays = useMemo(() => uniqueRelays([
    ...(event?.kind === LIVE_EVENT ? parseLiveStream(event)?.relays.slice(0, 2) ?? [] : []),
    ...config.relayMetadata.relays.filter((relay) => relay.write).map((relay) => relay.url), ...discovery,
  ]).slice(0, 6), [config.relayMetadata.relays, discovery, event]);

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
  const comment = draft.audience === audience ? draft.text : '';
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
  const nut = useNutzapTarget(user && user.pubkey !== pubkey && !publicLightningAddress ? pubkey : undefined);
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
          const result = await payInvoiceWithNote(backend, payment.invoice, payment.note, payment.omitWalletMetadata);
          if (signal.aborted) return;
          setStep({ name: 'done', sats: payment.sats, pending: result.pending, feedback: noteFeedback(result.noteStatus), sharingFeedback: result.sharingFeedback });
          void queryClient.invalidateQueries({ queryKey: ['wallet'] });
        } catch (error) {
          if (signal.aborted) return;
          if (alreadyPaid(error)) setStep({ name: 'done', sats: payment.sats, alreadyPaid: true });
          else setStep({ ...payment, name: 'invoice', retry: true, omitWalletMetadata: payment.omitWalletMetadata || error instanceof NwcMetadataRejectedError,
            issue: error instanceof Error ? error.message : t('Your wallet could not pay.') });
        }
        return;
      }
      try {
        if (await payWithWebLN(payment.invoice, signal)) {
          if (!signal.aborted) setStep({ name: 'done', sats: payment.sats });
          return;
        }
      } catch (error) {
        if (signal.aborted) return;
        if (alreadyPaid(error)) setStep({ name: 'done', sats: payment.sats, alreadyPaid: true });
        else if (uncertainPayment(error)) setStep({ name: 'done', sats: payment.sats, pending: true });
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
  const invoice = step.name === 'invoice' ? step.invoice : undefined;
  const invoiceSats = step.name === 'invoice' ? step.sats : 0;
  const issuer = step.name === 'invoice' ? step.issuer : undefined;
  const requestId = step.name === 'invoice' && typeof step.note !== 'string' ? step.note.nostr?.id : undefined;
  useEffect(() => {
    if (!invoice || !issuer || !requestId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const filter = { kinds: [9735], authors: [issuer], '#p': [pubkey], since: nowSeconds() - 120 };
        for await (const message of nostr.req([filter], { signal: controller.signal, relays })) {
          if (controller.signal.aborted) return;
          if (message[0] !== 'EVENT') continue;
          if (!message[2].tags.some(([name, value]) => name === 'bolt11' && value === invoice)) continue;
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
  const paidSats = step.name === 'done' && !step.pending ? step.sats : 0;
  const reportPaid = useEffectEvent((sats: number) => onPaid?.(sats));
  useEffect(() => {
    if (paidSats > 0) reportPaid(paidSats);
  }, [paidSats]);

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
      <DialogContent className="sm:max-w-sm" showCloseButton={step.name !== 'working'}
        onTouchStartCapture={e => { if (active.current) e.stopPropagation(); }}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Zap className="size-5 shrink-0 fill-amber-400 text-amber-500" />
            <span className="shrink-0 whitespace-nowrap">{t('Zap')}</span>
            <bdi dir="auto" title={name} className="min-w-0 truncate">{name}</bdi>
          </DialogTitle>
          <DialogDescription>{wallet.configured === 'spark' && isLocalWalletAddress(lnurl) && step.name !== 'invoice'
            ? t('No fee') : event?.kind === EMOJI_PACK_KIND ? t('Send sats for this emoji pack.')
            : event?.kind === ARTICLE_KIND ? t('Send sats for this article.') : event ? t('Send sats for this post.') : t('Send sats with Lightning.')}</DialogDescription>
        </DialogHeader>

        {(step.name === 'amount' || step.name === 'working') && (
          <>
            <DialogBody>
              <fieldset className="min-w-0 space-y-4" disabled={step.name === 'working'}>
                {publicLightningAddress && <p className="text-sm text-muted-foreground">{t('Your profile, amount and zap message may appear on the supporters list.')}</p>}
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
                  placeholder={t('Other amount (sats)')}
                  aria-label={t('Other amount in sats')}
                  value={custom}
                  onChange={(eventChange) => setCustom(eventChange.target.value.replace(/\D/g, '').slice(0, 9))}
                />
                {pay && (delivery !== 'local' || wallet.configured) && (
                  <div className="space-y-1">
                    <Input placeholder={delivery === 'zap' ? t('Public zap message (optional)') : delivery === 'comment' ? t('Comment to recipient (optional)') : t('Private history note (optional)')} aria-label={noteLabel} aria-describedby="zap-message-help"
                      maxLength={140} value={comment} dir="auto" onChange={e => setDraft({ audience, text: e.target.value })} />
                    <p id="zap-message-help" className="text-xs text-muted-foreground">{delivery === 'zap' ? t('Your signed message can appear in the public zap receipt.')
                      : delivery === 'comment' ? tf('Shared with the recipient’s wallet. Up to {n} characters.', { n: pay.commentAllowed })
                      : t('This recipient doesn’t accept comments. Your note stays in your wallet history on this device.')}
                      {wallet.configured && delivery !== 'local' && t(' Your wallet may also keep it for apps with access to your payment history.')}</p>
                  </div>
                )}
                {pay && delivery === 'local' && !wallet.configured && <p className="text-xs text-muted-foreground">{t('This recipient doesn’t accept comments.')}</p>}
                {publicLightningAddress && descriptor.data && !pay && <p role="alert">{t('This wallet cannot accept public zaps right now.')}</p>}
                {descriptor.isError && (
                  <div role="alert" className="space-y-1 text-sm">
                    <p>{descriptor.error.message}</p>
                    <Button variant="outline" onClick={() => void descriptor.refetch()}>{t('Retry wallet lookup')}</Button>
                  </div>
                )}
              </fieldset>
            </DialogBody>
            <DialogFooter className={onChoosePlainPayment || nut.info ? 'flex-col sm:flex-col' : undefined}>
              <Button className="h-11 w-full rounded-xl" disabled={!user || !pay || !(amount > 0) || step.name === 'working'} onClick={() => void zap()}>
                {step.name === 'working' || (!!user && descriptor.isLoading) ? <Loader2 className="motion-safe:animate-spin" /> : <Zap />}
                {!user ? t('Log in to zap') : descriptor.isLoading ? t('Finding wallet…') : `${t('Zap')} ${amount > 0 ? amount.toLocaleString() : ''} ${t('sats')}`}
              </Button>
              {nut.info && step.name === 'amount' && (
                <Button variant="outline" className="h-11 w-full rounded-xl" disabled={!(amount > 0) || amount > nut.available}
                  title={amount > nut.available ? tf('Up to {sats} sats in ecash', { sats: nut.available.toLocaleString() }) : undefined}
                  onClick={() => void sendEcash()}>
                  <Nut /> {t('Send as ecash')}
                </Button>
              )}
              {onChoosePlainPayment && step.name === 'amount' && <Button variant="ghost" onClick={() => onChoosePlainPayment(amount)}>
                {t('Pay without showing my Nostr profile')}
              </Button>}
            </DialogFooter>
          </>
        )}

        {step.name === 'invoice' && (
          <>
            <DialogBody className="flex flex-col items-center gap-4">
              {step.issue && <p role="alert" className="text-sm text-destructive">{step.issue}</p>}
              {step.retry && <Button variant="outline" className="w-full" onClick={() => void zap(step)}>
                {step.omitWalletMetadata ? t('Pay without wallet metadata') : t('Retry with connected wallet')}
              </Button>}
              <PaymentQRCode invoice={step.invoice} />
              <p className="text-center text-sm text-muted-foreground">
                {tf('Pay {sats} sats with a Lightning wallet.', { sats: step.sats.toLocaleString() })}{step.retry && step.note && t(' Payments made elsewhere do not save a history note here.')}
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
              <span className="flex size-14 items-center justify-center rounded-full bg-amber-400 text-stone-950">
                <Check className="size-7" />
              </span>
              <p className="font-display text-lg font-bold">{step.alreadyPaid ? t('Invoice already paid') : `${step.pending ? t('Sending') : t('Zapped')} ${step.sats.toLocaleString()} sats`}</p>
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
