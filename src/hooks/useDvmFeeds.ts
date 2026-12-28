import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import * as nip04 from 'nostr-tools/nip04';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { useMemo, useState } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { ARTICLE_KIND } from '@/lib/social/articles';
import {
  DVM_RELAYS, FEED_REQUEST, FEED_RESULT, type FeedService, feedbackInvoice, feedbackProblem, feedParams, feedRequestTags, feedResultIds,
  HANDLER_INFO, JOB_FEEDBACK, parseFeedAddress, parseFeedService, type SavedFeed,
} from '@/lib/social/dvmFeeds';
import { ZAP_GOAL } from '@/lib/social/goals';
import { NOTE } from '@/lib/social/notes';
import { POLL } from '@/lib/social/polls';
import { THREAD, VOICE } from '@/lib/social/postKinds';
import { queryRelays } from '@/lib/social/queryRelays';

type Pool = ReturnType<typeof useNostr>['nostr'];

const WEEK = 7 * 24 * 60 * 60;
/** What a feed may show: notes, polls, goals and articles. */
const FEED_KINDS = new Set([NOTE, POLL, ZAP_GOAL, ARTICLE_KIND, THREAD, VOICE]);
/** How long a service has to answer. */
const ANSWER_MS = 25_000;
/** And once it says it is working on it. */
const WORKING_MS = 90_000;
const NONE: NostrEvent[] = [];

/** Why a feed has nothing to show. */
export class FeedProblem extends Error {
  /** `invoice`: what the service asks to be paid, if it sent one. */
  constructor(readonly reason: 'payment' | 'error' | 'silent', readonly invoice?: string) {
    super(reason === 'payment' ? t('This feed asks for payment.') : reason === 'error' ? t('This feed had a problem.') : t("This feed didn't answer."));
  }
}

/** Feed services that served feeds in the last week, the busiest first. */
export function useFeedServices(enabled = true) {
  const { nostr } = useNostr();
  return useQuery({
    queryKey: ['social', 'feed-services'],
    enabled,
    staleTime: 60 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    queryFn: async ({ signal }): Promise<FeedService[]> => {
      // Anyone can announce a service; one that answers requests is real and alive.
      const since = Math.floor(Date.now() / 1000) - WEEK;
      const results = await queryRelays(nostr, DVM_RELAYS, [{ kinds: [FEED_RESULT], since, limit: 1000 }], signal);
      const activity = new Map<string, number>();
      for (const event of results) activity.set(event.pubkey, (activity.get(event.pubkey) ?? 0) + 1);
      const busiest = [...activity].sort((a, b) => b[1] - a[1]).slice(0, 80).map(([pubkey]) => pubkey);
      if (!busiest.length) return [];
      const announcements = await queryRelays(
        nostr, DVM_RELAYS, [{ kinds: [HANDLER_INFO], authors: busiest, '#k': [String(FEED_REQUEST)], limit: 300 }], signal,
      );
      const latest = new Map<string, { service: FeedService; at: number }>();
      for (const event of announcements) {
        const service = parseFeedService(event, activity.get(event.pubkey) ?? 0);
        const known = service && latest.get(service.address);
        if (service && (!known || known.at < event.created_at)) latest.set(service.address, { service, at: event.created_at });
      }
      return [...latest.values()].map(({ service }) => service).sort((a, b) => b.activity - a.activity || a.name.localeCompare(b.name));
    },
  });
}

/** A request waiting for its payment, kept so the paid answer is still found (this visit only). */
interface OpenRequest {
  id: string;
  secret: Uint8Array;
  paid: boolean;
}
const openRequests = new Map<string, OpenRequest>();

/**
 * Asks `service` for its feed, from a new throwaway key, and waits for its answer on the relays
 * it uses: the listed post ids, or why there are none. A request already paid for is not sent
 * again: its answer is waited for.
 */
async function askForFeed(nostr: Pool, slot: string, service: string, person: string | undefined, locked: boolean, onWorking: () => void, signal: AbortSignal): Promise<string[]> {
  const open = openRequests.get(slot);
  const resumed = open?.paid ? open : undefined;
  const secret = resumed?.secret ?? generateSecretKey();
  const request = resumed ? undefined : finalizeEvent({
    kind: FEED_REQUEST,
    created_at: Math.floor(Date.now() / 1000),
    // NIP-90 locks parameters with NIP-04, between the throwaway key and the service's.
    content: locked ? nip04.encrypt(secret, service, JSON.stringify(feedParams(person))) : '',
    tags: feedRequestTags(service, person, locked),
  }, secret);
  const id = resumed?.id ?? request!.id;
  const finished = new AbortController();
  const stop = AbortSignal.any([signal, finished.signal]);
  const filter: NostrFilter = { kinds: [FEED_RESULT, JOB_FEEDBACK], authors: [service], '#e': [id] };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<string[]>((resolve, reject) => {
      /** Posts a service sent while still working. */
      let sample: string[] = [];
      const waitFor = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(() => sample.length ? resolve(sample) : reject(new FeedProblem('silent')), ms);
      };
      waitFor(resumed ? WORKING_MS : ANSWER_MS);
      let working = false;
      stop.addEventListener('abort', () => reject(signal.reason), { once: true });
      const read = (event: NostrEvent): string[] => {
        const encrypted = event.tags.some(([name]) => name === 'encrypted');
        try {
          return feedResultIds(encrypted ? nip04.decrypt(secret, service, event.content) : event.content);
        } catch {
          return [];
        }
      };
      const listen = async (url: string) => {
        try {
          for await (const message of nostr.relay(url).req([filter], { signal: stop })) {
            if (message[0] !== 'EVENT') continue;
            const event = message[2];
            // Only the service itself answers this request.
            if (event.pubkey !== service || !event.tags.some(([name, value]) => name === 'e' && value === id)) continue;
            if (event.kind === FEED_RESULT) {
              openRequests.delete(slot);
              return resolve(read(event));
            }
            const problem = feedbackProblem(event);
            if (problem === 'payment') {
              // Paid already: this is the request for it, seen again.
              if (resumed) continue;
              openRequests.set(slot, { id, secret, paid: false });
              return reject(new FeedProblem('payment', feedbackInvoice(event)));
            }
            if (problem) {
              openRequests.delete(slot);
              return reject(new FeedProblem(problem));
            }
            if (event.content) sample = read(event);
            if (!working) {
              working = true;
              waitFor(WORKING_MS);
              onWorking();
            }
          }
        } catch {
          // This relay is gone; the others may still answer.
        }
      };
      for (const url of DVM_RELAYS) void listen(url);
      if (!request) return;
      let failed = 0;
      for (const url of DVM_RELAYS) {
        nostr.relay(url).event(request, { signal: stop }).catch(() => {
          if (++failed === DVM_RELAYS.length) reject(new FeedProblem('silent'));
        });
      }
    });
  } finally {
    clearTimeout(timer);
    finished.abort();
  }
}

/** A saved feed's posts, in the order its service chose. Asked again after 5 minutes. */
export function useDvmFeed(feed: SavedFeed) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const social = useSocialRelays();
  const relays = useMemo(() => uniqueRelays([...social, ...DVM_RELAYS]), [social]);
  const service = parseFeedAddress(feed.a)?.pubkey;
  // Only a personalized feed learns who is asking.
  const person = feed.personal ? user?.pubkey : undefined;
  const slot = `${feed.a}|${person ?? ''}`;
  const [working, setWorking] = useState(false);
  const query = useQuery({
    queryKey: ['social', 'dvm-feed', feed.a, person ?? ''],
    enabled: !!service,
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    // Every try is a new request to the service: only when the person asks.
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<NostrEvent[]> => {
      if (!service) return [];
      setWorking(false);
      const ids = await askForFeed(nostr, slot, service, person, !!person && !!feed.encrypted, () => setWorking(true), signal);
      if (!ids.length) return [];
      const found = await queryRelays(nostr, relays, [{ ids }], signal, { max: 10_000 });
      const byId = new Map(found.filter((event) => FEED_KINDS.has(event.kind)).map((event) => [event.id, event]));
      return ids.flatMap((id) => byId.get(id) ?? []);
    },
  });
  const events = useVisible(useUndeleted(query.data ?? NONE, relays));
  return {
    ...query,
    events,
    /** The service said it is making the feed. */
    working: working && query.isFetching,
    /** Its invoice was paid: wait for the feed that was paid for. */
    paid: () => {
      const open = openRequests.get(slot);
      if (open) open.paid = true;
      void query.refetch();
    },
  };
}
