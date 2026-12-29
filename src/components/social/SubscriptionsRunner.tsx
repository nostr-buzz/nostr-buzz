import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ToastAction } from '@/components/ui/toast';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useQuickZap } from '@/hooks/useQuickZap';
import { lastPaidHere, type MySubscription, rememberPayment, useMySubscriptions } from '@/hooks/useSubscriptions';
import { useToast } from '@/hooks/useToast';
import { useWallet } from '@/hooks/useWallet';
import { nowSeconds } from '@/lib/dm/nip17';
import { t, tf } from '@/lib/i18n';
import { profilePath } from '@/lib/profilePath';
import { readHistoryInvoice } from '@/lib/wallet/bolt11';
import { NwcPaymentRejectedError } from '@/lib/wallet/nwc';
import { DailyLimitError } from '@/lib/wallet/paymentActivity';
import { walletInvoiceState } from '@/lib/wallet/invoiceState';
import { AUTO_RENEW_LIMIT, isDue, PERIOD, RENEW_AHEAD } from '@/lib/social/subscriptions';

const TRY_PREFIX = 'nostr-buzz:subscription-try:';
/** A renewal that failed is tried again after this long. */
const RETRY_AFTER = 12 * 3600;
/** Look again this often, as paid time runs out without anything new from the relays. */
const CHECK_MS = 30 * 60_000;

/**
 * A renewal follows a payment this device made, and never comes sooner than a period after it.
 * A creator's receipts alone can't start one: their own service signs those.
 */
function mayRenew({ subscription }: MySubscription, now: number): boolean {
  const last = lastPaidHere(subscription.id, subscription.sats);
  return last !== undefined && now - last >= PERIOD - RENEW_AHEAD;
}

/** The last renewal tried here: for which paid time, and when. */
function lastTry(id: string): { until: number; at: number; invoice?: string } | undefined {
  try {
    const [period, time, invoice] = (localStorage.getItem(TRY_PREFIX + id) ?? '').split(':');
    const until = Number(period), at = Number(time);
    return Number.isSafeInteger(until) && Number.isSafeInteger(at) ? { until, at, invoice } : undefined;
  } catch {
    return undefined;
  }
}

function noteTry(id: string, until: number, at: number, invoice = '') {
  try {
    localStorage.setItem(TRY_PREFIX + id, `${until}:${at}:${invoice}`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Renews monthly subscriptions while the app is open: a day before the paid time runs out, the
 * connected wallet pays the next month, if "Renew automatically" is on and the wallet is unlocked.
 * One tab does it. A subscription unpaid for over a week waits for the person instead.
 */
export function SubscriptionsRunner() {
  const { user } = useCurrentUser();
  const { settings } = useChatSettings();
  const wallet = useWallet();
  const quick = useQuickZap();
  const ready = !!user && settings.autoRenew && !!wallet.backend;
  const mine = useMySubscriptions(ready);
  const client = useQueryClient();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!ready) return;
    const timer = setInterval(() => setTick(n => n + 1), CHECK_MS);
    return () => clearInterval(timer);
  }, [ready]);

  const stillDue = useEffectEvent((member: MySubscription) => ready && mine.data?.some(current =>
    current.subscription.id === member.subscription.id && current.offered && current.paidUntil === member.paidUntil && isDue(current, nowSeconds())));

  const renew = useEffectEvent(async (list: MySubscription[]) => {
    const now = nowSeconds();
    let paid = false;
    for (const member of list) {
      if (!member.offered || member.paidUntil <= 0 || !isDue(member, now) || now - member.paidUntil > AUTO_RENEW_LIMIT || !mayRenew(member, now)) continue;
      const { subscription } = member;
      const tried = lastTry(subscription.id);
      if (tried?.until === member.paidUntil) {
        if (tried.invoice) {
          if (tried.invoice === 'confirmed' || !wallet.backend) continue;
          const terms = readHistoryInvoice(tried.invoice);
          if (!terms || terms.msats !== subscription.sats * 1000) continue;
          const status = await walletInvoiceState(wallet.backend, { ...terms, sats: subscription.sats }, 'outgoing', AbortSignal.timeout(30_000)).catch(() => undefined);
          if (status === 'completed') {
            if (!noteTry(subscription.id, member.paidUntil, now, 'confirmed')) continue;
            rememberPayment(subscription.id, subscription.sats);
            paid = true;
          } else if (status === 'failed') noteTry(subscription.id, member.paidUntil, now);
          continue;
        }
        if (now - tried.at < RETRY_AFTER) continue;
      }
      const open = () => navigate(profilePath(member.creator));
      try {
        if (!stillDue(member) || !noteTry(subscription.id, member.paidUntil, now)) continue;
        const outcome = await quick.send(subscription.event, subscription.sats, '', member.creator, invoice => {
          if (!stillDue(member)) throw new Error(t('Subscription is no longer due.'));
          if (!noteTry(subscription.id, member.paidUntil, now, invoice)) throw new Error(t('Could not save the payment attempt on this device.'));
        });
        if (outcome === 'pending') {
          toast({ title: t('Payment pending'), description: t('Check wallet history for confirmation before sending again.') });
          continue;
        }
        noteTry(subscription.id, member.paidUntil, now, 'confirmed');
        rememberPayment(subscription.id, subscription.sats);
        paid = true;
        toast({
          title: t('Subscription renewed'),
          description: tf('{sats} sats for another month', { sats: subscription.sats.toLocaleString() }),
          action: <ToastAction altText={t('Open')} onClick={open}>{t('Open')}</ToastAction>,
        });
      } catch (error) {
        if (error instanceof NwcPaymentRejectedError || error instanceof DailyLimitError) noteTry(subscription.id, member.paidUntil, now);
        if (error instanceof DailyLimitError) {
          toast({
            title: t('Daily automatic payment limit'),
            description: tf('Review the {sats} sat renewal on the creator’s profile.', { sats: subscription.sats.toLocaleString() }),
            action: <ToastAction altText={t('Review payment')} onClick={open}>{t('Review payment')}</ToastAction>,
          });
          continue;
        }
        toast({
          title: t('Could not renew a subscription'),
          description: error instanceof Error ? error.message : undefined,
          variant: 'destructive',
          action: <ToastAction altText={t('Open')} onClick={open}>{t('Open')}</ToastAction>,
        });
      }
    }
    if (paid) void client.invalidateQueries({ queryKey: ['subscriptions', 'mine'] });
  });

  useEffect(() => {
    const list = mine.data;
    if (!ready || !list?.length) return;
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (locks) void locks.request('nostr-buzz:subscription-renewals', { ifAvailable: true }, async lock => { if (lock) await renew(list); });
    else void renew(list);
  }, [ready, mine.data, tick]);

  return null;
}
