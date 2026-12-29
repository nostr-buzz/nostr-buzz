import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { myReportsKey } from '@/hooks/useCovers';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useSocialRelays } from '@/hooks/useSocial';
import { MUTE_LIST_KIND } from '@/lib/blocklist';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { rememberDeleted } from '@/lib/social/localDeletions';
import { queryRelays } from '@/lib/social/queryRelays';
import { parseReport, type Report, REPORT_KIND, type ReportReason, reportTags } from '@/lib/social/reports';

/** Big relays that keep reports and mute lists, asked besides the account's own. */
const WIDE_RELAYS = ['wss://relay.ditto.pub/', 'wss://relay.primal.net/', 'wss://relay.dreamith.to/'];

function useStandingRelays(): string[] {
  const social = useSocialRelays(true);
  return useMemo(() => uniqueRelays([...social, ...WIDE_RELAYS]), [social]);
}

const newestFirst = (reports: Report[]) => reports.sort((a, b) => b.at - a.at);
const none: NostrEvent[] = [];

/** Public reports (NIP-56) that name the account, newest first. Withdrawn ones are left out. */
export function useReportsAboutMe() {
  const { nostr } = useNostr();
  const me = useCurrentUser().user?.pubkey;
  const relays = useStandingRelays();
  const query = useQuery({
    queryKey: ['social', 'reports-about', me, relays],
    enabled: !!me,
    staleTime: 5 * 60_000,
    queryFn: ({ signal }) => me ? queryRelays(nostr, relays, [{ kinds: [REPORT_KIND], '#p': [me], limit: 200 }], signal) : [],
  });
  const kept = useUndeleted(query.data ?? none, relays, !!query.data?.length);
  const reports = useMemo(() => newestFirst(kept.flatMap(event => {
    const report = parseReport(event);
    return report && report.subject === me && report.reporter !== me ? [report] : [];
  })), [kept, me]);
  return { ...query, reports };
}

/**
 * People whose public mute list names the account. A private (encrypted) mute cannot be seen by
 * anyone but its owner, so this is a floor, not the whole picture.
 */
export function useMutedBy() {
  const { nostr } = useNostr();
  const me = useCurrentUser().user?.pubkey;
  const relays = useStandingRelays();
  return useQuery({
    queryKey: ['social', 'muted-by', me, relays],
    enabled: !!me,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }): Promise<string[]> => {
      if (!me) return [];
      const lists = await queryRelays(nostr, relays, [{ kinds: [MUTE_LIST_KIND], '#p': [me], limit: 200 }], signal);
      // Only someone's newest list counts: an older one may name a person they let go since.
      const latest = new Map<string, NostrEvent>();
      for (const list of lists) {
        if (list.kind !== MUTE_LIST_KIND || list.pubkey === me) continue;
        const known = latest.get(list.pubkey);
        if (!known || list.created_at > known.created_at) latest.set(list.pubkey, list);
      }
      return [...latest.values()]
        .filter(list => list.tags.some(([name, value]) => name === 'p' && value === me))
        .sort((a, b) => b.created_at - a.created_at)
        .map(list => list.pubkey);
    },
  });
}

/**
 * People the account follows who reported this person. Strangers' reports are left out: anyone
 * can file one, so only those from people the account chose to trust say something.
 */
export function useReportedByFollows(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const me = useCurrentUser().user?.pubkey;
  const follows = useFollows(me).data;
  const relays = useStandingRelays();
  const enabled = !!me && !!pubkey && pubkey !== me && !!follows?.length;
  const query = useQuery({
    queryKey: ['social', 'reported-by-follows', me, pubkey, follows?.length ?? 0, relays],
    enabled,
    staleTime: 10 * 60_000,
    queryFn: async ({ signal }) => {
      if (!pubkey || !follows?.length) return [];
      // Relays cap how many authors one filter may name.
      const filters = [];
      for (let i = 0; i < follows.length && i < 2000; i += 500) {
        filters.push({ kinds: [REPORT_KIND], '#p': [pubkey], authors: follows.slice(i, i + 500), limit: 100 });
      }
      return queryRelays(nostr, relays, filters, signal);
    },
  });
  const kept = useUndeleted(query.data ?? none, relays, !!query.data?.length);
  return useMemo(() => {
    const trusted = new Set(follows ?? []);
    const latest = new Map<string, Report>();
    for (const event of kept) {
      const report = parseReport(event);
      if (!report || report.subject !== pubkey || !trusted.has(report.reporter)) continue;
      const known = latest.get(report.reporter);
      if (!known || report.at > known.at) latest.set(report.reporter, report);
    }
    return newestFirst([...latest.values()]);
  }, [kept, follows, pubkey]);
}

/** Reports the account sent, newest first. */
export function useMyReports() {
  const { nostr } = useNostr();
  const me = useCurrentUser().user?.pubkey;
  const relays = useStandingRelays();
  const query = useQuery({
    queryKey: ['social', 'reports-mine', me, relays],
    enabled: !!me,
    staleTime: 60_000,
    queryFn: ({ signal }) => me ? queryRelays(nostr, relays, [{ kinds: [REPORT_KIND], authors: [me], limit: 100 }], signal) : [],
  });
  const kept = useUndeleted(query.data ?? none, relays, !!query.data?.length);
  const reports = useMemo(() => newestFirst(kept.flatMap(event => parseReport(event) ?? [])), [kept]);
  return { ...query, reports };
}

/** Report a person, or one post of theirs. The report is public and signed by the account. */
export function useSendReport() {
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ pubkey, reason, eventId, text }: { pubkey: string; reason: ReportReason; eventId?: string; text?: string }) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      return publish({ kind: REPORT_KIND, content: text?.trim() ?? '', tags: reportTags(pubkey, reason, eventId) });
    },
    onSuccess: (_, { eventId }) => {
      // Out of the feeds at once.
      if (eventId) client.setQueryData<string[]>(myReportsKey(user?.pubkey), (ids) => [...new Set([...ids ?? [], eventId])].sort());
      void client.invalidateQueries({ queryKey: ['social', 'reports-mine'] });
    },
  });
}

/** Take back a report the account sent (a deletion request: relays that honour it drop the report). */
export function useWithdrawReport() {
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (report: Report) => {
      if (!user || report.reporter !== user.pubkey) throw new Error(t('You need to be logged in.'));
      await publish({ kind: 5, content: '', tags: [['e', report.id], ['k', String(REPORT_KIND)]] });
      rememberDeleted([{ pubkey: user.pubkey, id: report.id }]);
      client.setQueryData<string[]>(myReportsKey(user.pubkey), (ids) => ids?.filter((id) => id !== report.eventId));
    },
  });
}
