import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useLayoutEffect, useRef } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { refreshGoal } from '@/hooks/useGoals';
import { useWallet } from '@/hooks/useWallet';
import { signedProfileUrl } from '@/hooks/useZapIssuers';
import { t, tf } from '@/lib/i18n';
import { readStoredWallet } from '@/lib/wallet/storage';
import { SUBSCRIBE_KIND } from '@/lib/social/subscriptions';
import { ZAP_GOAL } from '@/lib/social/goals';
import { signInteraction } from '@/lib/social/signInteraction';
import { NwcMetadataRejectedError } from '@/lib/wallet/nwc';
import { alreadyPaid, payInvoiceWithNote, type PaymentNote } from '@/lib/wallet/paymentNotes';
import { fetchLnurlPay, fetchZapInvoice, type LnurlPay, requireLocalSparkRoute } from '@/lib/zap';
import { zapRequestRelays, zapTemplate } from '@/lib/zapRequest';

/** `pending`: the wallet took it but hasn't confirmed it yet. */
export type QuickZapResult = 'paid' | 'pending';

/**
 * A zap without the zap window: the connected wallet pays a fixed amount to an event's author
 * at once. `ready` is false without a wallet that pays on its own; the window is the way then.
 */
export function useQuickZap() {
  const { user } = useCurrentUser();
  const wallet = useWallet();
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const discovery = useDiscoveryRelays();
  const queryClient = useQueryClient();
  const owner = useRef(user?.pubkey);
  useLayoutEffect(() => { owner.current = user?.pubkey; return () => { owner.current = undefined; }; }, [user?.pubkey]);
  const relayList = config.relayMetadata.relays;

  /** `to`: who gets paid, when it isn't the event's author (a subscription goes to its creator). */
  const send = useCallback(async (event: NostrEvent, sats: number, comment: string, to = event.pubkey, beforePay?: (invoice: string) => void): Promise<QuickZapResult> => {
    if (!user || !wallet.configured) throw new Error(t('Connect a wallet to zap in one press.'));
    const pubkey = to;
    const instance = readStoredWallet(user.pubkey)?.instance;
    function checkAccount() {
      if (!user || owner.current !== user.pubkey || !instance || readStoredWallet(user.pubkey)?.instance !== instance) {
        throw new Error(t('The active wallet changed. Reopen this zap.'));
      }
    }
    checkAccount();

    // The author's signed profile names their wallet: the one already loaded, else ask once.
    let profile = queryClient.getQueryData<{ event?: NostrEvent }>(['nostr', 'author', pubkey])?.event;
    if (!profile) {
      const events = await nostr.query([{ kinds: [0], authors: [pubkey], limit: 1 }], { signal: AbortSignal.timeout(4000), relays: discovery });
      profile = events.sort((a, b) => b.created_at - a.created_at)[0];
    }
    const lnurl = signedProfileUrl(profile, pubkey);
    if (!lnurl) throw new Error(t('This person can’t receive zaps.'));
    const pay = await queryClient.fetchQuery<LnurlPay>({
      queryKey: ['lnurl-pay', lnurl],
      queryFn: ({ signal }) => fetchLnurlPay(lnurl, AbortSignal.any([signal, AbortSignal.timeout(10_000)])),
      staleTime: 60_000,
    });

    if (event.kind === SUBSCRIBE_KIND && !pay.allowsNostr) throw new Error(t('Their wallet can’t take subscriptions.'));
    checkAccount();
    const msats = sats * 1000;
    if (!Number.isSafeInteger(msats) || msats < pay.minSendable || msats > pay.maxSendable) {
      throw new Error(tf('Choose between {min} and {max} sats.', { min: Math.ceil(pay.minSendable / 1000), max: Math.floor(pay.maxSendable / 1000) }));
    }
    const text = comment.trim();
    const write = relayList.filter((relay) => relay.write).map((relay) => relay.url);
    const relays = zapRequestRelays(event, write, discovery);
    const request = pay.allowsNostr ? await signInteraction(user, zapTemplate(pubkey, event, msats, text, relays)) : undefined;
    const invoice = await fetchZapInvoice(pay, request, msats, !pay.allowsNostr && pay.commentAllowed ? text : undefined);
    if (wallet.configured === 'spark') requireLocalSparkRoute(lnurl, invoice);
    const note: PaymentNote = request ? { comment: text, nostr: request } : pay.commentAllowed && text ? { comment: text } : text;

    checkAccount();
    const backend = await wallet.connect();
    checkAccount();
    const automatic = { automatic: true, beforePay: () => { checkAccount(); beforePay?.(invoice); } };
    try {
      let result;
      try {
        result = await payInvoiceWithNote(backend, invoice, note, false, automatic);
      } catch (error) {
        // A wallet that refuses the note still pays without it.
        if (!(error instanceof NwcMetadataRejectedError)) throw error;
        checkAccount();
        result = await payInvoiceWithNote(backend, invoice, note, true, automatic);
      }
      return result.pending ? 'pending' : 'paid';
    } catch (error) {
      if (alreadyPaid(error)) return 'pending';
      throw error;
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      if (event.kind === ZAP_GOAL) refreshGoal(queryClient, event.id);
    }
  }, [user, wallet, nostr, discovery, queryClient, relayList]);

  return { ready: !!user && !!wallet.configured, send };
}
