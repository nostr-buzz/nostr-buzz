import type { NostrEvent, NostrMetadata } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { boxOf, playEffect } from '@/components/buzz/effects/load';
import { UserAvatar } from '@/components/chat/UserAvatar';
import { ZapTierMark } from '@/components/social/ZapTierPicker';
import { ToastAction } from '@/components/ui/toast';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type SocialNotification, useZapRelays, zapActivityKey } from '@/hooks/useSocial';
import { toast } from '@/hooks/useToast';
import { useZapIssuers } from '@/hooks/useZapIssuers';
import { isPersonPath } from '@/lib/profilePath';
import { getDelivery, notificationPermission, PUSH_ZAP_EVENT, showLocalNotification } from '@/lib/push/client';
import { claimZapAlert, formatZapAlert } from '@/lib/push/store';
import { ZAP_RECEIPT } from '@/lib/social/notes';
import { parseSocialZapReceipt, parseZapNotification, type ZapNotification } from '@/lib/social/zapNotification';
import { zapPower } from '@/lib/zapTiers';

import { t } from '@/lib/i18n';
const HISTORY_LIMIT = 100;
const focused = () => document.visibilityState === 'visible' && document.hasFocus();

/** One subscription per active account. The same receipt may arrive from several relays and Web Push. */
export function IncomingZaps() {
  const { user } = useCurrentUser();
  const owner = user?.pubkey;
  const { data: issuers } = useZapIssuers();
  const { nostr } = useNostr();
  const relays = useZapRelays();
  const { pathname } = useLocation();
  const onSocial = /^\/social(?:\/|$)|^\/(?:note1|nevent1|naddr1)/i.test(pathname) || isPersonPath(pathname);
  const blocked = useBlockedSet();
  const excluded = useMemo(() => new Set([...blocked, owner ?? '']), [blocked, owner]);
  const { settings } = useChatSettings();
  const client = useQueryClient();
  const navigate = useNavigate();

  // Once the toast has slid in, lightning strikes its symbol (a lighter strike than sending one).
  const celebrate = (zap: ZapNotification) => {
    window.setTimeout(() => {
      const mark = document.querySelector(`[data-zap-toast="${CSS.escape(zap.paymentHash)}"]`);
      if (mark) playEffect('zap', { outgoing: false, start: performance.now(), shake: false, power: zapPower(zap.sats), anchor: boxOf(mark) });
    }, 450);
  };

  // Read the current privacy settings and route after the cross-tab display claim commits.
  const present = useEffectEvent(async (zap: ZapNotification) => {
    if (!owner || !settings.notifications || excluded.has(zap.actor)) return;
    const author = zap.actor ? client.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', zap.actor])?.metadata : undefined;
    const alert = formatZapAlert(zap, settings.notificationPreviews, author?.display_name || author?.name);
    if (focused()) {
      if (window.location.pathname === '/social/notifications') return;
      toast({
        description: (
          <span className="flex items-center gap-3">
            {/* The zap's symbol, with the sender on its corner: the lightning strikes it once the toast is in. */}
            <span data-zap-toast={zap.paymentHash} className="relative shrink-0">
              <ZapTierMark sats={zap.sats} live className="size-10 rounded-xl" iconClassName="size-5" />
              {!zap.anonymous && <UserAvatar pubkey={zap.actor} className="absolute -end-1.5 -bottom-1.5 size-5 ring-2 ring-background" />}
            </span>
            <span className="min-w-0">
              <span dir="auto" className="block font-semibold text-foreground">{alert.title}</span>
              <span dir="auto" className="line-clamp-3 break-words">{alert.body}</span>
            </span>
          </span>
        ),
        action: <ToastAction altText={t('View zap')} onClick={() => navigate(alert.url)}>{t('View')}</ToastAction>,
      });
      celebrate(zap);
    } else {
      const picture = settings.notificationPreviews && !zap.anonymous ? author?.picture : undefined;
      await showLocalNotification(alert.title, alert.body, 'zap:' + owner + ':' + zap.paymentHash, alert.url, !settings.notificationSound, undefined, picture);
    }
  });

  const receive = useEffectEvent(async (event: NostrEvent, alertSince: number, signal: AbortSignal) => {
    if (!owner || signal.aborted) return;
    const now = Math.floor(Date.now() / 1000);
    if (event.created_at > now + 60) return;
    const zap = parseSocialZapReceipt(event, owner, issuers ?? [], blocked);
    if (!zap) return;
    client.setQueryData<SocialNotification[]>(zapActivityKey(owner, issuers), (rows = []) => {
      // A signed request may be reused for two genuinely paid invoices.
      const matches = (row: SocialNotification) => row.paymentHash === zap.paymentHash ||
        (row.requestId === zap.requestId && !(row.verified && zap.verified));
      if (rows.some(row => matches(row) && (row.verified || !zap.verified))) return rows;
      const row: SocialNotification = { event, type: 'zap', ...zap };
      return [row, ...rows.filter(item => !matches(item))]
        .sort((a, b) => b.event.created_at - a.event.created_at).slice(0, HISTORY_LIMIT);
    });
    // Backfilled history is visible in the feed without announcing old payments on login.
    if (!zap.verified || zap.actor === owner || event.created_at < Math.max(alertSince, now - 120) || !settings.notifications) return;
    if (zap.anonymous && !parseZapNotification(event, owner, issuers ?? [], excluded)) return;
    // A registered device gets one native notification, even with the feed in front.
    // The focused page still updates its activity cache above.
    if (getDelivery() === 'push' || (!focused() && notificationPermission() !== 'granted')) return;
    if (await claimZapAlert(owner, zap.paymentHash) && !signal.aborted) await present(zap);
  });

  useEffect(() => {
    if (!owner || (!onSocial && !issuers?.length)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const since = Math.floor(Date.now() / 1000);
    const historyReady = () => client.setQueryData<SocialNotification[]>(zapActivityKey(owner, issuers), rows => rows ?? []);
    // A disconnected relay may never signal the end of stored events.
    const historyTimeout = setTimeout(historyReady, 8000);
    let retry: ReturnType<typeof setTimeout>;
    const listen = async () => {
      try {
        const filter = { kinds: [ZAP_RECEIPT], '#p': [owner], limit: HISTORY_LIMIT };
        // Keep a separate quota for the current wallet. Social history includes previous providers.
        const filters = issuers?.length ? [{ ...filter, authors: issuers }] : [];
        for await (const msg of nostr.req(onSocial ? [...filters, filter] : filters, { signal, relays })) {
          if (msg[0] === 'EVENT') void receive(msg[2], since, signal);
          if (msg[0] === 'EOSE') {
            clearTimeout(historyTimeout);
            historyReady();
          }
        }
      } catch {
        // A dropped relay connection can be retried with the same account and filter.
      }
      if (!signal.aborted) retry = setTimeout(listen, 5000);
    };
    const onPush = (event: Event) => {
      const detail = (event as CustomEvent<{ owner?: string; receipt?: NostrEvent }>).detail;
      if (detail?.owner === owner && detail.receipt) void receive(detail.receipt, 0, signal);
    };
    window.addEventListener(PUSH_ZAP_EVENT, onPush);
    void listen();
    return () => {
      controller.abort();
      clearTimeout(historyTimeout);
      clearTimeout(retry);
      window.removeEventListener(PUSH_ZAP_EVENT, onPush);
    };
  }, [nostr, relays, owner, issuers, client, onSocial]);
  return null;
}
