import { useQueryClient } from '@tanstack/react-query';
import { nip19 } from 'nostr-tools';
import { useEffect, useEffectEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ToastAction } from '@/components/ui/toast';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useQuickZap } from '@/hooks/useQuickZap';
import { type MySubscription, rememberPayment, useMySubscriptions } from '@/hooks/useSubscriptions';
import { useToast } from '@/hooks/useToast';
import { useWallet } from '@/hooks/useWallet';
import { nowSeconds } from '@/lib/dm/nip17';
import { t, tf } from '@/lib/i18n';
import { AUTO_RENEW_LIMIT, isDue } from '@/lib/social/subscriptions';

const TRY_PREFIX = 'nostr-buzz:subscription-try:';
/** A renewal that failed is tried again after this long. */
const RETRY_AFTER = 12 * 3600;
/** Look again this often, as paid time runs out without anything new from the relays. */
const CHECK_MS = 30 * 60_000;

/** The last renewal tried here: for which paid time, and when. */
function lastTry(id: string): { until: number; at: number } | undefined {
  try {
    const [until, at] = (localStorage.getItem(TRY_PREFIX + id) ?? '').split(':').map(Number);
    return Number.isSafeInteger(until) && Number.isSafeInteger(at) ? { until, at } : undefined;
  } catch {
    return undefined;
  }
}

function noteTry(id: string, until: number, at: number) {
  try { localStorage.setItem(TRY_PREFIX + id, `${until}:${at}`); } catch { /* In memory only: the next check runs after a reload. */ }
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

  const renew = useEffectEvent(async (list: MySubscription[]) => {
    const now = nowSeconds();
    let paid = false;
    for (const member of list) {
      if (!member.offered || member.paidUntil <= 0 || !isDue(member, now) || now - member.paidUntil > AUTO_RENEW_LIMIT) continue;
      const { subscription } = member;
      const tried = lastTry(subscription.id);
      if (tried && tried.until === member.paidUntil && now - tried.at < RETRY_AFTER) continue;
      noteTry(subscription.id, member.paidUntil, now);
      const open = () => navigate(`/${nip19.npubEncode(member.creator)}`);
      try {
        await quick.send(subscription.event, subscription.sats, '', member.creator);
        rememberPayment(subscription.id, subscription.sats);
        paid = true;
        toast({
          title: t('Subscription renewed'),
          description: tf('{sats} sats for another month', { sats: subscription.sats.toLocaleString() }),
          action: <ToastAction altText={t('Open')} onClick={open}>{t('Open')}</ToastAction>,
        });
      } catch (error) {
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
