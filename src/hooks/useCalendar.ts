import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useMemo } from 'react';

import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { GLOBAL_RELAYS, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import {
  CALENDAR_KINDS, type CalendarDraft, type CalendarEvent, calendarTags, DAY, isOver, latestCalendarEvents, latestRsvps,
  parseCalendarEvent, RSVP, type Rsvp, type RsvpStatus, rsvpTags, startsLocal, TIME_EVENT,
} from '@/lib/social/calendar';
import { rememberDeleted } from '@/lib/social/localDeletions';
import { queryRelays } from '@/lib/social/queryRelays';

export type EventScope = 'following' | 'everyone';

const now = () => Math.floor(Date.now() / 1000);
const NO_RELAYS: string[] = [];
/** How far ahead the list looks for timed events, by their day tags. */
const DAYS_AHEAD = 120;

function chunks<T>(list: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size));
}

export interface EventLists {
  upcoming: CalendarEvent[];
  past: CalendarEvent[];
}

/** Calendar events (NIP-52) from people followed or everyone: coming up, and recently over. */
export function useCalendarEvents(scope: EventScope) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const me = user?.pubkey;
  const following = scope === 'following' && !!me;
  const follows = useFollows(following ? me : undefined);
  const social = useSocialRelays();
  const relays = useMemo(() => following ? social : uniqueRelays([...social, ...GLOBAL_RELAYS]), [following, social]);
  const authors = useMemo(() => following && follows.data && me ? [...new Set([...follows.data, me])] : undefined,
    [following, follows.data, me]);

  const query = useQuery({
    queryKey: ['calendar', 'events', following ? me : 'everyone', relays, authors?.length ?? 0],
    enabled: !following || !!authors,
    queryFn: async ({ signal }) => {
      // Timed events name the days they fall on, so the coming months are asked for by day.
      const today = Math.floor(now() / DAY);
      const days = Array.from({ length: DAYS_AHEAD + 1 }, (_, index) => String(today - 1 + index));
      const base: NostrFilter[] = [{ kinds: [TIME_EVENT], '#D': days, limit: 300 }, { kinds: CALENDAR_KINDS, limit: 300 }];
      const filters = authors ? chunks(authors, 500).flatMap((list) => base.map((filter) => ({ ...filter, authors: list }))) : base;
      const events = await queryRelays(nostr, relays, filters, signal, { grace: 1500, max: 8000 });
      return events.filter((event) => CALENDAR_KINDS.includes(event.kind) && verifyEvent(event));
    },
    staleTime: 60_000,
  });

  const visible = useVisible(query.data);
  // The newest version of each, then without those their authors deleted (older versions must not come back).
  const newest = useMemo(() => latestCalendarEvents(visible), [visible]);
  const kept = useUndeleted(useMemo(() => newest.map((event) => event.event), [newest]), relays);
  const lists = useMemo((): EventLists | undefined => {
    if (!query.data) return undefined;
    const at = now();
    const ids = new Set(kept.map((event) => event.id));
    const all = newest.filter((event) => ids.has(event.event.id));
    // Events that began days ago and run for months would top the list all that time: they come after those still ahead.
    const running = (event: CalendarEvent) => Number(startsLocal(event) < at - DAY);
    return {
      upcoming: all.filter((event) => !isOver(event, at))
        .sort((a, b) => running(a) - running(b) || startsLocal(a) - startsLocal(b)),
      past: all.filter((event) => isOver(event, at)).sort((a, b) => startsLocal(b) - startsLocal(a)),
    };
  }, [query.data, newest, kept]);

  return { ...query, lists, relays, waitingForFollows: following && follows.isPending };
}

function eventKey(kind: number, pubkey: string, identifier: string) {
  return ['calendar', 'event', kind, pubkey, identifier];
}

/** One calendar event by its address: the newest version, from its author only. */
export function useCalendarEvent(kind: number, pubkey: string, identifier: string, hints: string[] = NO_RELAYS) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const relays = useMemo(() => uniqueRelays([...hints, ...social]), [hints, social]);
  return useQuery({
    queryKey: eventKey(kind, pubkey, identifier),
    queryFn: async ({ signal }) => {
      const events = await queryRelays(nostr, relays, [{ kinds: [kind], authors: [pubkey], '#d': [identifier], limit: 5 }], signal, { grace: 1200, max: 8000 });
      const newest = events.filter((event) => event.pubkey === pubkey && event.kind === kind && verifyEvent(event))
        .sort((a, b) => b.created_at - a.created_at)[0];
      return (newest && parseCalendarEvent(newest)) ?? null;
    },
    staleTime: 30_000,
  });
}

/** Everyone's answers to some calendar events, by event address and then by person. */
export function useRsvps(coordinates: string[], hints: string[] = NO_RELAYS) {
  const { nostr } = useNostr();
  const social = useSocialRelays();
  const blocked = useBlockedSet();
  const relays = useMemo(() => uniqueRelays([...hints, ...social]), [hints, social]);
  const joined = [...new Set(coordinates)].sort().join('|');
  const list = useMemo(() => joined ? joined.split('|') : [], [joined]);
  const query = useQuery({
    queryKey: ['calendar', 'rsvps', list],
    enabled: list.length > 0,
    queryFn: async ({ signal }) => {
      const filters = chunks(list, 100).map((part) => ({ kinds: [RSVP], '#a': part, limit: 1000 }));
      const events = await queryRelays(nostr, relays, filters, signal, { grace: 1200, max: 8000 });
      return events.filter((event) => event.kind === RSVP && verifyEvent(event));
    },
    // Showing more events asks again: keep the answers already known meanwhile.
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const answers = useMemo(() => {
    const byEvent = new Map<string, Map<string, Rsvp>>();
    for (const coordinate of list) {
      const people = latestRsvps(query.data ?? [], coordinate);
      for (const pubkey of people.keys()) if (blocked.has(pubkey)) people.delete(pubkey);
      byEvent.set(coordinate, people);
    }
    return byEvent;
  }, [list, query.data, blocked]);
  return { ...query, answers };
}

/** Answer a calendar event: going, maybe or can't go. A second answer replaces the first. */
export function useAnswer() {
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ event, status, current }: { event: CalendarEvent; status: RsvpStatus; current?: Rsvp }) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      const identifier = current?.identifier ?? `rsvp-${now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
      const signed = await publish({ kind: RSVP, content: '', tags: rsvpTags(event, status, identifier) });
      client.setQueriesData<NostrEvent[]>({ queryKey: ['calendar', 'rsvps'] }, (old) => old ? [...old, signed] : old);
      return signed;
    },
  });
}

/** Create a calendar event, or save changes to one of this account's own. */
export function useSaveCalendarEvent() {
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ draft, kind, base }: { draft: CalendarDraft; kind: number; base?: NostrEvent }) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (base && (base.pubkey !== user.pubkey || base.kind !== kind)) throw new Error(t('Only the host can change it.'));
      const signed = await publish({ kind, content: draft.description, tags: calendarTags(draft, base?.tags) });
      const saved = parseCalendarEvent(signed);
      if (!saved) throw new Error(t('The relays did not save it.'));
      client.setQueryData(eventKey(kind, user.pubkey, draft.identifier), saved);
      void client.invalidateQueries({ queryKey: ['calendar', 'events'] });
      return saved;
    },
  });
}

/** Take one of this account's calendar events down (NIP-09). */
export function useDeleteCalendarEvent() {
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (event: CalendarEvent) => {
      if (!user || event.author !== user.pubkey) throw new Error(t('Only the host can change it.'));
      await publish({ kind: 5, content: '', tags: [['e', event.event.id], ['a', event.coordinate], ['k', String(event.event.kind)]] });
      rememberDeleted([event.event]);
      client.setQueryData(eventKey(event.event.kind, event.author, event.identifier), null);
      void client.invalidateQueries({ queryKey: ['calendar', 'events'] });
    },
  });
}
