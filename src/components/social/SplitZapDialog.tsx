import { ScrollArea } from '@/components/ui/scroll-area';
import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, Clock, Loader2, MessageSquareText, Split, Wallet, Zap } from 'lucide-react';
import { makeZapRequest } from 'nostr-tools/nip57';
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { boxOf, playEffect, warmEffects } from '@/components/buzz/effects/load';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ZapTierPicker } from '@/components/social/ZapTierPicker';
import { estimatePaymentFee } from '@/lib/wallet/fees';
import { PaymentEstimate } from '@/components/wallet/PaymentEstimate';
import { invoiceError } from '@/lib/wallet/paymentRequest';
import { invoicePaymentHash } from '@/lib/wallet/bolt11';
import { SatsInput } from '@/components/wallet/SatsInput';
import { wholeSats } from '@/lib/wallet/amount';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAppContext } from '@/hooks/useAppContext';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useWalletInvoiceStatus } from '@/hooks/useWalletInvoiceStatus';
import type { WalletBackend } from '@/lib/wallet/types';
import { useWallet } from '@/hooks/useWallet';
import { signedProfileUrl } from '@/hooks/useZapIssuers';
import { uniqueRelays } from '@/lib/dm/relays';
import { locale, t, tf } from '@/lib/i18n';
import { queryRelays } from '@/lib/social/queryRelays';
import { signInteraction } from '@/lib/social/signInteraction';
import { type ZapShare, parseZapSplits, splitSats, withShares } from '@/lib/social/zapSplits';
import { cn } from '@/lib/utils';
import { alreadyPaid, payInvoiceWithNote, type PaymentNote } from '@/lib/wallet/paymentNotes';
import { type LnurlPay, fetchLnurlPay, fetchZapInvoice, payWithWebLN, requireLocalSparkRoute } from '@/lib/zap';
import { zapRequestRelays } from '@/lib/zapRequest';
import { isTierMessage, type ZapTier, zapPower, zapTier } from '@/lib/zapTiers';

interface Recipient extends ZapShare {
  lnurl?: string;
  pay?: LnurlPay;
  /** Why this person can't be paid; their part then goes to the others. */
  problem?: string;
}

type PartStatus = 'waiting' | 'paying' | 'done' | 'pending' | 'failed';
interface Part extends Recipient { sats: number }
interface PreparedPart extends Part { invoice: string; note: PaymentNote; backend?: WalletBackend; fee?: number }
interface Outcome { status: PartStatus; error?: string; invoice?: string; wallet?: WalletBackend }

const number = (value: number) => value.toLocaleString(locale());
const percent = (share: number) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(share);

/** Each person's Lightning wallet, looked up before anything is paid. */
function useRecipients(event: NostrEvent, splits: ZapShare[]) {
  const { nostr } = useNostr();
  const discovery = useDiscoveryRelays();
  return useQuery({
    queryKey: ['zap-split', event.id, splits.map(split => [split.pubkey, split.weight]), discovery],
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }): Promise<Recipient[]> => {
      const relays = uniqueRelays([...splits.flatMap(split => split.relay ? [split.relay] : []), ...discovery]).slice(0, 8);
      const profiles = await queryRelays(nostr, relays, [{ kinds: [0], authors: splits.map(split => split.pubkey), limit: splits.length * 2 }], signal, { max: 6000 });
      return Promise.all(splits.map(async (split): Promise<Recipient> => {
        const latest = profiles.filter(profile => profile.kind === 0 && profile.pubkey === split.pubkey)
          .sort((a, b) => b.created_at - a.created_at)[0];
        const lnurl = signedProfileUrl(latest, split.pubkey);
        if (!lnurl) return { ...split, problem: t('No Lightning address') };
        try {
          return { ...split, lnurl, pay: await fetchLnurlPay(lnurl, AbortSignal.any([signal, AbortSignal.timeout(10_000)])) };
        } catch {
          return { ...split, lnurl, problem: t('Wallet not reachable') };
        }
      }));
    },
  });
}

/** A zap request to one person in the split, about the post (NIP-57: `p` is who gets paid). */
function splitZapRequest(recipient: string, event: NostrEvent, msats: number, comment: string, relays: string[]) {
  const request = makeZapRequest({ pubkey: recipient, amount: msats, comment, relays });
  request.tags.push(['e', event.id], ['k', String(event.kind)]);
  if (event.kind >= 30000 && event.kind < 40000) {
    const identifier = event.tags.find(([name]) => name === 'd')?.[1];
    if (identifier !== undefined) request.tags.push(['a', `${event.kind}:${event.pubkey}:${identifier}`]);
  }
  return request;
}

/**
 * Zap a post whose author shares its zaps (NIP-57 zap splits): one amount, paid to each person in
 * their part, one after another from the connected wallet. Nothing is paid until every wallet answered.
 */
export function SplitZapDialog({ event, onOpenChange }: { event: NostrEvent; onOpenChange: (open: boolean) => void }) {
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const discovery = useDiscoveryRelays();
  const wallet = useWallet();
  const queryClient = useQueryClient();
  const splits = useMemo(() => parseZapSplits(event), [event]);
  const recipients = useRecipients(event, splits);
  const [sats, setSats] = useState(1000);
  const [custom, setCustom] = useState('');
  const [comment, setComment] = useState(() => zapTier(1000)?.message ?? '');
  /** The person wrote the message themselves: picking a ready zap keeps it. */
  const [ownMessage, setOwnMessage] = useState(false);
  const pick = (tier: ZapTier) => {
    setSats(tier.sats);
    setCustom('');
    if (ownMessage && comment.trim() && !isTierMessage(comment)) return;
    setComment(tier.message);
    setOwnMessage(false);
  };
  const [phase, setPhase] = useState<'amount' | 'preparing' | 'review' | 'paying' | 'done'>('amount');
  const [prepared, setPrepared] = useState<PreparedPart[]>([]);
  const [reviewError, setReviewError] = useState('');
  const [outcomes, setOutcomes] = useState<Map<string, Outcome>>(new Map());
  const [paid, setPaid] = useState<Part[]>([]);
  const active = useRef<AbortController | null>(null);
  const openingWallet = useRef(wallet.backend);
  const [openingKind] = useState(wallet.configured);
  useLayoutEffect(() => {
    if (openingKind !== wallet.configured || (openingWallet.current && wallet.backend !== openingWallet.current)) {
      active.current?.abort();
      onOpenChange(false);
    } else openingWallet.current = wallet.backend;
  }, [openingKind, wallet.configured, wallet.backend, onOpenChange]);
  useLayoutEffect(() => () => active.current?.abort(), []);

  const amount = custom ? wholeSats(custom) : sats;
  // A goal's zaps are tallied on the goal's own relays (NIP-75).
  const relays = useMemo(() => zapRequestRelays(event, config.relayMetadata.relays.filter(relay => relay.write).map(relay => relay.url), discovery),
    [config.relayMetadata.relays, discovery, event]);
  // Only people whose wallet answered share the amount.
  const ready = useMemo(() => withShares((recipients.data ?? []).filter(item => item.pay)), [recipients.data]);
  const parts: Part[] = useMemo(() => splitSats(amount, ready), [amount, ready]);
  const tooSmall = parts.find(part => part.pay && part.sats * 1000 < part.pay.minSendable);
  const tooLarge = parts.find(part => part.pay && part.sats * 1000 > part.pay.maxSendable);
  const canPay = !!wallet.configured || !!window.webln;

  const prepare = async (todo: Part[]) => {
    if (!user || active.current || !todo.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setReviewError('');
    setPhase('preparing');
    try {
      const backend = wallet.configured ? await wallet.connect() : undefined;
      signal.throwIfAborted();
      if (openingWallet.current && openingWallet.current !== backend) throw new Error(t('The active wallet changed. Reopen this zap.'));
      const preparedParts: PreparedPart[] = [];
      const seen = new Set<string>();
      for (const part of todo) {
        if (!part.pay) throw new Error(t('No Lightning address'));
        const msats = part.sats * 1000;
        const text = comment.trim();
        const request = part.pay.allowsNostr ? await signInteraction(user, splitZapRequest(part.pubkey, event, msats, text, relays)) : undefined;
        signal.throwIfAborted();
        const plainComment = !request && part.pay.commentAllowed && text ? text.slice(0, part.pay.commentAllowed) : undefined;
        const invoice = await fetchZapInvoice(part.pay, request, msats, plainComment, signal);
        if (backend?.kind === 'spark') requireLocalSparkRoute(part.lnurl, invoice);
        const hash = invoicePaymentHash(invoice);
        if (!hash || seen.has(hash)) throw new Error(t('Each recipient must supply a distinct invoice.'));
        seen.add(hash);
        const fee = await estimatePaymentFee(backend, invoice);
        signal.throwIfAborted();
        preparedParts.push({ ...part, note: request ? { comment: text, nostr: request } : text, invoice, fee, backend });
      }
      setPrepared(preparedParts);
      setPhase('review');
    } catch (error) {
      if (!signal.aborted) {
        setReviewError(error instanceof Error ? error.message : t('Could not get an invoice.'));
        setPhase(paid.length ? 'done' : 'amount');
      }
    } finally { active.current = null; }
  };

  const payPart = async ({ invoice, note, backend }: PreparedPart, signal: AbortSignal): Promise<Outcome> => {
    try {
      const problem = invoiceError(invoice);
      if (problem) throw new Error(t(problem));
      if (backend) {
        if (openingWallet.current && openingWallet.current !== backend) throw new Error(t('The active wallet changed. Reopen this zap.'));
        try {
          const result = await payInvoiceWithNote(backend, invoice, note, true, { beforePay: () => signal.throwIfAborted() });
          return result.pending ? { status: 'pending', invoice, wallet: backend } : { status: 'done' };
        } catch (error) {
          if (alreadyPaid(error)) return { status: 'pending', invoice, wallet: backend };
          throw error;
        }
      }
      const outcome = await payWithWebLN(invoice, signal);
      if (outcome !== 'unavailable') return { status: outcome === 'paid' ? 'done' : 'pending' };
      return { status: 'failed', error: t('No wallet to pay with.') };
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error.message : t('Your wallet could not pay.') };
    }
  };

  /** Pays the given parts one by one. A retry passes only the ones that failed. */
  const run = async (todo: PreparedPart[]) => {
    if (active.current || !todo.length) return;
    const controller = new AbortController();
    active.current = controller;
    setPhase('paying');
    setPaid(current => [...current.filter(part => !todo.some(next => next.pubkey === part.pubkey)), ...todo]);
    setOutcomes(current => {
      const next = new Map(current);
      for (const part of todo) next.set(part.pubkey, { status: 'waiting' });
      return next;
    });
    try {
      for (const part of todo) {
        if (controller.signal.aborted) return;
        setOutcomes(current => new Map(current).set(part.pubkey, { status: 'paying' }));
        const outcome = await payPart(part, controller.signal);
        if (controller.signal.aborted) return;
        setOutcomes(current => new Map(current).set(part.pubkey, outcome));
      }
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      setPhase('done');
    } finally {
      active.current = null;
    }
  };

  const close = (open: boolean) => {
    if (!open && active.current) {
      if (phase !== 'preparing') return;
      active.current.abort();
    }
    onOpenChange(open);
  };

  const sent = paid.filter(part => outcomes.get(part.pubkey)?.status === 'done');
  const pending = paid.filter(part => outcomes.get(part.pubkey)?.status === 'pending');
  const failed = paid.filter(part => outcomes.get(part.pubkey)?.status === 'failed');
  const sentSats = sent.reduce((sum, part) => sum + part.sats, 0);

  // Sent: lightning strikes the bolt in the title (in 3D, where the device can).
  const bolt = useRef<SVGSVGElement>(null);
  const { settings } = useChatSettings();
  const struck = phase === 'done' ? sentSats : 0;
  const strike = useEffectEvent((total: number) => {
    playEffect('zap', { outgoing: true, start: performance.now(), shake: settings.buzzShake, power: zapPower(total), anchor: boxOf(bolt.current) });
  });
  useEffect(() => {
    if (struck > 0) strike(struck);
  }, [struck]);
  useEffect(() => warmEffects(), []);

  // Every part confirmed: the dialog closes by itself once the lightning has struck.
  const settled = phase === 'done' && paid.length > 0 && paid.every(part => outcomes.get(part.pubkey)?.status === 'done');
  const dismiss = useEffectEvent(() => onOpenChange(false));
  useEffect(() => {
    if (!settled) return;
    const timer = setTimeout(dismiss, 2500);
    return () => clearTimeout(timer);
  }, [settled]);
  const rows: (Recipient & { sats?: number })[] = phase === 'amount' || phase === 'preparing'
    ? (recipients.data ?? []).map(item => ({ ...item, sats: parts.find(part => part.pubkey === item.pubkey)?.sats }))
    : phase === 'review' ? prepared : paid;

  const reviewSats = prepared.reduce((sum, part) => sum + part.sats, 0);
  const totalFee = prepared.reduce<number | undefined>((sum, part) =>
    sum === undefined || part.fee === undefined ? undefined : sum + part.fee, 0);
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className="zap-dialog sm:max-w-sm" showCloseButton={phase !== 'paying'}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Zap ref={bolt} aria-hidden="true" className="size-5 shrink-0 fill-amber-400 text-amber-500" />
            {phase !== 'done' ? t('Split zap')
              : failed.length || pending.length ? tf('Sent to {done} of {total}', { done: number(sent.length), total: number(paid.length) })
              : t('Zapped')}
          </DialogTitle>
          <DialogDescription>
            {phase === 'done'
              ? tf('{sats} sats sent.', { sats: number(sentSats) })
              : tf('This post shares its zaps with {n} people.', { n: number(splits.length) })}
          </DialogDescription>
        </DialogHeader>

        <ScrollArea asChild className="zap-scroll-frame" media="(width < 40rem), (pointer: coarse) and (orientation: landscape) and (height < 32rem)">
          <div className="zap-form">
            <DialogBody className="space-y-4">
              {reviewError && <p role="alert" className="text-sm text-destructive">{reviewError}</p>}
              {phase === 'review' && <PaymentEstimate sats={reviewSats} fee={totalFee} />}
              {phase === 'done' && pending.length > 0 && <p role="status" className="text-sm text-muted-foreground">{t('Check wallet history for confirmation before sending again.')}</p>}
              {phase === 'amount' && (
                <div className="min-w-0 space-y-3">
                  <ZapTierPicker selected={custom ? undefined : sats} onPick={pick} />
                  <div className="relative">
                    <Zap aria-hidden="true" className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 fill-amber-400 text-amber-500" />
                    <SatsInput inputMode="numeric" placeholder={t('Other amount (sats)')} aria-label={t('Other amount in sats')} value={custom}
                      className="h-11 rounded-xl ps-10 pe-14 tabular-nums"
                      onValueChange={setCustom} />
                    {custom && <span aria-hidden="true" className="pointer-events-none absolute end-3.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{t('sats')}</span>}
                  </div>
                  <div className="relative">
                    <MessageSquareText aria-hidden="true" className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input placeholder={t('Public zap message (optional)')} aria-label={t('Public zap message')} maxLength={140} dir="auto"
                      className="h-11 rounded-xl ps-10"
                      value={comment} onChange={change => { setComment(change.target.value); setOwnMessage(true); }} />
                  </div>
                </div>
              )}

              <section aria-labelledby="split-people">
                <h3 id="split-people" className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <Split aria-hidden="true" className="size-3.5" />{t('Split between')}
                </h3>
                {recipients.isPending ? (
                  <ul aria-busy="true" aria-label={t('Loading')} className="space-y-2">
                    {splits.map(split => (
                      <li key={split.pubkey} className="flex items-center gap-3 py-1">
                        <Skeleton className="size-8 rounded-full" /><Skeleton className="h-4 flex-1" /><Skeleton className="h-4 w-12" />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <ul className="divide-y rounded-xl border">
                    {rows.map(item => {
                      const outcome = phase === 'review' ? undefined : outcomes.get(item.pubkey);
                      const note = item.problem ?? outcome?.error ?? (outcome?.status === 'pending' ? t('Sending') : undefined);
                      return (
                        <li key={item.pubkey} className={cn('flex min-h-12 items-center gap-3 px-3 py-2', item.problem && 'opacity-60')}>
                          <UserAvatar pubkey={item.pubkey} className="size-8 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <AuthorName pubkey={item.pubkey} className="block truncate text-sm font-medium" />
                            {note && <p className="truncate text-xs text-muted-foreground" title={note}>{note}</p>}
                          </div>
                          {item.sats !== undefined && !item.problem && (
                            <span className="shrink-0 text-end text-sm tabular-nums">
                              <span className="font-semibold">⚡ {number(item.sats)}</span>
                              {phase === 'review' && <span className="block text-xs text-muted-foreground">
                                {t('Fee')} · {prepared.find(part => part.pubkey === item.pubkey)?.fee?.toLocaleString(locale()) ?? t('Unknown')} {t('sats')}
                              </span>}
                              {phase === 'amount' && ready.length > 1 && (
                                <span className="block text-xs text-muted-foreground">{percent(ready.find(share => share.pubkey === item.pubkey)?.share ?? 0)}</span>
                              )}
                            </span>
                          )}
                          {outcome && <StatusIcon outcome={outcome} onSettled={status => {
                            setOutcomes(current => current.get(item.pubkey) === outcome
                              ? new Map(current).set(item.pubkey, { status }) : current);
                            void queryClient.invalidateQueries({ queryKey: ['wallet'] });
                          }} />}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {phase === 'amount' && (recipients.isError || recipients.data?.some(item => item.problem)) && <div className="mt-2 space-y-2">
                  <p role="status" className="text-sm text-muted-foreground">{ready.length
                    ? t('Only the available recipients will share this amount.') : t('Could not look up their wallets.')}</p>
                  <Button variant="outline" disabled={recipients.isFetching} onClick={() => void recipients.refetch()}>{t('Retry wallet lookup')}</Button>
                </div>}
              </section>

              {phase === 'amount' && recipients.isSuccess && (
                !ready.length ? <p role="alert" className="text-sm text-muted-foreground">{t('No one in this split can receive zaps right now.')}</p>
                : tooSmall?.pay ? <p role="alert" className="text-sm text-muted-foreground">{tf('Each person needs at least {n} sats. Try a larger amount.', { n: number(Math.ceil(tooSmall.pay.minSendable / 1000)) })}</p>
                : tooLarge ? <p role="alert" className="text-sm text-muted-foreground">{t('Too much for one of their wallets. Try a smaller amount.')}</p>
                : !canPay ? <p className="text-sm text-muted-foreground">{t('Connect a wallet to split zaps.')}</p>
                : null
              )}
            </DialogBody>

            <DialogFooter>
              {phase === 'amount' && !canPay && (
                <Button asChild className="h-11 w-full rounded-xl"><Link to="/wallet"><Wallet aria-hidden="true" /> {t('Set up wallet')}</Link></Button>
              )}
              {phase === 'preparing' && <Button disabled><Loader2 className="motion-safe:animate-spin" />{t('Preparing payment…')}</Button>}
              {phase === 'review' && <>
                <Button variant="outline" onClick={() => setPhase(paid.length ? 'done' : 'amount')}>{t('Back')}</Button>
                <Button onClick={() => void run(prepared)}>{tf('Zap {sats} sats', { sats: number(reviewSats) })}</Button>
              </>}
              {(phase === 'paying' || (phase === 'amount' && canPay)) && (
                <Button className="h-11 w-full rounded-xl" disabled={!user || phase === 'paying' || !parts.length || !!tooSmall || !!tooLarge} onClick={() => void prepare(parts)}>
                  {phase === 'paying' || recipients.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Zap />}
                  {!user ? t('Log in to zap') : phase === 'paying' ? t('Sending…') : t('Review payment')}
                </Button>
              )}
              {phase === 'done' && (
                <div className="flex w-full gap-2">
                  {failed.length > 0 && <Button className="h-11 flex-1 rounded-xl" onClick={() => void prepare(failed)}>{t('Try again')}</Button>}
                  <Button variant="outline" className="h-11 flex-1 rounded-xl" onClick={() => close(false)}>{t('Done')}</Button>
                </div>
              )}
            </DialogFooter>
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}

function StatusIcon({ outcome, onSettled }: { outcome: Outcome; onSettled(status: 'done' | 'failed'): void }) {
  const { status } = outcome;
  useWalletInvoiceStatus(outcome.wallet, outcome.invoice, 'outgoing', result => onSettled(result === 'completed' ? 'done' : 'failed'));
  if (status === 'paying') return <Loader2 aria-label={t('Sending…')} className="size-5 shrink-0 text-muted-foreground motion-safe:animate-spin" />;
  if (status === 'done') {
    return (
      <span role="img" aria-label={t('Zapped')} className="grid size-6 shrink-0 place-items-center rounded-full bg-amber-400 text-stone-950">
        <Check aria-hidden="true" className="size-4" strokeWidth={3} />
      </span>
    );
  }
  if (status === 'pending') return <Clock aria-label={t('Sending')} className="size-5 shrink-0 text-muted-foreground" />;
  if (status === 'failed') return <AlertCircle aria-label={t('Failed')} className="size-5 shrink-0 text-destructive" />;
  return <span aria-hidden="true" className="size-5 shrink-0 rounded-full border-2 border-dashed border-muted-foreground/40" />;
}
