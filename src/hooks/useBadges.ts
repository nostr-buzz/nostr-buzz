import { isSupporterAward, SUPPORTER_BADGE } from '@/lib/supporterBadge';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useSocialRelays } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { articleRelayHints } from '@/lib/social/articles';
import {
  type Badge, BADGE_AWARD, type BadgeAward, badgeCoordinate, BADGE_DEFINITION, LEGACY_PROFILE_BADGES,
  LEGACY_PROFILE_BADGES_ID, otherListTags, parseBadgeCoordinate, parseShownBadges, PROFILE_BADGES, shownBadgeTags,
} from '@/lib/social/badges';
import {
  addChange, type ChangeShown, dropChanges, keepOwnBadges, knownAwards, knownBadges, openOwnBadges, type PersonBadges, personBadges, rememberBadgeEvents, shownLists,
} from '@/lib/social/badgeStore';
import { queryRelays } from '@/lib/social/queryRelays';

const HEX64 = /^[0-9a-f]{64}$/;
const KEY = ['social', 'badges'] as const;

/** Where badges are read: the reading relays, plus the writing relays for the user's own. */
function useBadgeRelays(hints: readonly string[] = []): string[] {
  const social = useSocialRelays(true);
  const hintKey = JSON.stringify(hints);
  return useMemo(() => uniqueRelays([...social, ...articleRelayHints(JSON.parse(hintKey) as string[])]), [social, hintKey]);
}

type Ask = (filters: NostrFilter[]) => Promise<NostrEvent[]>;

/** Asks for the definitions behind a set of coordinates, each of its own issuer only, and for what those issuers deleted. */
async function askBadges(ask: Ask, coordinates: Iterable<string>): Promise<void> {
  const byIssuer = new Map<string, Set<string>>();
  for (const coordinate of coordinates) {
    const parsed = parseBadgeCoordinate(coordinate);
    if (!parsed) continue;
    const wanted = byIssuer.get(parsed.pubkey) ?? new Set<string>();
    wanted.add(parsed.identifier);
    byIssuer.set(parsed.pubkey, wanted);
  }
  if (!byIssuer.size) return;
  const issuers = [...byIssuer].slice(0, 60);
  const all = issuers.flatMap(([pubkey, identifiers]) => [...identifiers].map(identifier => badgeCoordinate(pubkey, identifier))).slice(0, 300);
  rememberBadgeEvents(await ask([
    ...issuers.map(([pubkey, identifiers]) => ({ kinds: [BADGE_DEFINITION], authors: [pubkey], '#d': [...identifiers].slice(0, 100) })),
    { kinds: [5], authors: issuers.map(([pubkey]) => pubkey), '#a': all },
  ]));
}

const listFilters = (pubkey: string): NostrFilter[] => [
  { kinds: [PROFILE_BADGES], authors: [pubkey], limit: 1 },
  { kinds: [LEGACY_PROFILE_BADGES], authors: [pubkey], '#d': [LEGACY_PROFILE_BADGES_ID], limit: 1 },
];

const personKey = (pubkey: string) => [...KEY, 'person', pubkey] as const;
const nowSeconds = () => Math.floor(Date.now() / 1000);

/** One badge, by its issuer and identifier. */
export function useBadge(pubkey: string, identifier: string, hints: readonly string[] = []) {
  const { nostr } = useNostr();
  const relays = useBadgeRelays(hints);
  return useQuery({
    queryKey: [...KEY, 'one', pubkey, identifier, relays],
    enabled: HEX64.test(pubkey) && !!identifier,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      await askBadges(filters => queryRelays(nostr, relays, filters, signal), [badgeCoordinate(pubkey, identifier)]);
      return knownBadges(pubkey).find(badge => badge.identifier === identifier) ?? null;
    },
  });
}

/** Every badge a person has made, newest first. */
export function useBadgesBy(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const relays = useBadgeRelays();
  return useQuery({
    queryKey: [...KEY, 'by', pubkey ?? '', relays],
    enabled: !!pubkey,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      if (!pubkey) return [];
      rememberBadgeEvents(await queryRelays(nostr, relays, [
        { kinds: [BADGE_DEFINITION], authors: [pubkey], limit: 200 },
        { kinds: [5], authors: [pubkey], '#k': [String(BADGE_DEFINITION)], limit: 200 },
      ], signal));
      return knownBadges(pubkey);
    },
  });
}

/** Who holds a badge: every award its issuer signed for it, newest first. */
export function useBadgeAwards(badge: Badge | null | undefined) {
  const { nostr } = useNostr();
  const relays = useBadgeRelays();
  const coordinate = badge ? badgeCoordinate(badge.pubkey, badge.identifier) : '';
  const issuer = badge?.pubkey;
  return useQuery({
    queryKey: [...KEY, 'awards', coordinate, relays],
    enabled: !!issuer,
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      if (!issuer) return { awards: [], holders: [] };
      rememberBadgeEvents(await queryRelays(nostr, relays, [{ kinds: [BADGE_AWARD], authors: [issuer], '#a': [coordinate], limit: 500 }], signal));
      const awards = knownAwards(award => award.coordinate === coordinate);
      // A person appears once, with the first award that named them.
      const first = new Map<string, BadgeAward>();
      for (const award of [...awards].reverse()) for (const pubkey of award.recipients) if (!first.has(pubkey)) first.set(pubkey, award);
      const holders = [...first].map(([pubkey, award]) => ({ pubkey, award })).sort((a, b) => b.award.event.created_at - a.award.event.created_at);
      return { awards, holders };
    },
  });
}

export interface ReceivedBadge {
  badge: Badge;
  award: BadgeAward;
  coordinate: string;
  /** On the person's profile. */
  shown: boolean;
}

/**
 * Everything about one person's badges: what they were given, and which of it they show.
 * An award counts only when the badge's own issuer signed it and it names this person.
 */
export function usePersonBadges(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useBadgeRelays();
  const blocked = useBlockedSet();
  const own = !!pubkey && user?.pubkey === pubkey;
  const query = useQuery<PersonBadges>({
    queryKey: [...personKey(pubkey ?? ''), relays],
    enabled: !!pubkey && HEX64.test(pubkey),
    staleTime: 60_000,
    // What is already known shows at once, also while the relays change.
    placeholderData: () => {
      if (!pubkey) return undefined;
      if (own) openOwnBadges(pubkey);
      const now = personBadges(pubkey);
      const { list, legacy } = shownLists(pubkey);
      return list || legacy ? now : undefined;
    },
    queryFn: async ({ signal }) => {
      if (!pubkey) return { received: [], shown: [] };
      if (own) openOwnBadges(pubkey);
      const ask: Ask = filters => queryRelays(nostr, relays, filters, signal);
      let answers = 0;
      // Asked apart, so a quick answer about awards does not cut the list off.
      const [lists, awards] = await Promise.all([
        queryRelays(nostr, relays, listFilters(pubkey), signal, { onAnswer: () => { answers++; } }),
        ask([{ kinds: [BADGE_AWARD], '#p': [pubkey], limit: 300 }]),
      ]);
      signal.throwIfAborted();
      rememberBadgeEvents([...lists, ...awards]);
      const { list, legacy } = shownLists(pubkey);
      // Without its list every badge would look new, so "no list" must come from the relays themselves.
      if (!list && !legacy && answers * 2 < relays.length) throw new Error(t("Couldn't load. Try again."));

      const mine = (award: BadgeAward) => award.recipients.includes(pubkey);
      const shown = parseShownBadges(list ?? legacy);
      // A shown badge may point at an award these relays did not return for the `#p` search.
      const found = new Set(knownAwards(mine).map(award => award.event.id));
      const missing = shown.map(item => item.awardId).filter(id => !found.has(id));
      if (missing.length) rememberBadgeEvents(await ask([{ kinds: [BADGE_AWARD], ids: missing.slice(0, 200) }]));

      const given = knownAwards(mine);
      await askBadges(ask, given.map(award => award.coordinate));
      // Some are only on their issuer's own relays, which the award may name.
      const defined = new Set(knownBadges().map(badge => badgeCoordinate(badge.pubkey, badge.identifier)));
      const lost = given.filter(award => !defined.has(award.coordinate));
      const hints = articleRelayHints(lost.flatMap(({ event }) => event.tags.flatMap(([name, , hint]) => (name === 'a' || name === 'p') && hint ? [hint] : [])));
      if (lost.length) {
        await askBadges(filters => queryRelays(nostr, uniqueRelays([...relays, ...hints]), filters, signal, { grace: 4000 }), lost.map(award => award.coordinate));
      }
      signal.throwIfAborted();
      if (own) keepOwnBadges(pubkey);
      return personBadges(pubkey);
    },
  });

  return useMemo(() => {
    const data = query.data;
    const visible = (data?.received ?? []).filter(item => !blocked.has(item.badge.pubkey));
    const byCoordinate = new Map(visible.map(item => [item.coordinate, item]));
    // Only a badge with a real award is shown, in the owner's order. Any award of it will do: some
    // badges are given twice, and must not ask to be added again.
    const shown: ReceivedBadge[] = (data?.shown ?? []).flatMap(({ coordinate }) => {
      const item = byCoordinate.get(coordinate);
      return item ? [{ ...item, shown: true }] : [];
    });
    // The app's own supporter badge is shown as soon as it is awarded: its owner earned it by
    // supporting nostr.buzz, and nobody else can give it. Every other badge waits to be accepted.
    const supporter = byCoordinate.get(SUPPORTER_BADGE);
    if (pubkey && supporter && !shown.some(item => item.coordinate === SUPPORTER_BADGE) && isSupporterAward(supporter.award.event, pubkey)) {
      shown.push({ ...supporter, shown: true });
    }
    const shownSet = new Set(shown.map(item => item.coordinate));
    const pending: ReceivedBadge[] = visible.filter(item => !shownSet.has(item.coordinate)).map(item => ({ ...item, shown: false }));
    return { shown, pending, isLoading: query.isLoading, isError: query.isError && !data, retry: query.refetch };
  }, [query.data, query.isLoading, query.isError, query.refetch, blocked, pubkey]);
}

export interface BadgeDraft {
  identifier: string;
  name: string;
  description: string;
  image?: string;
  thumb?: string;
  imageSize?: string;
  thumbSize?: string;
}

interface Waiting { change: ChangeShown; done: () => void; failed: (cause: unknown) => void }
/** Changes to shown badges on their way out, per person. One round at a time takes all that wait. */
const waiting = new Map<string, Waiting[]>();
const saving = new Set<string>();
const readAt = new Map<string, number>();
/** A list read this recently is not read again before the next change. */
const FRESH_MS = 15_000;

/** Create and edit badges, give them to people, and choose which ones a profile shows. */
export function useBadgeActions() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const relays = useBadgeRelays();
  const { mutateAsync: publish } = useNostrPublish();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const signedIn = () => {
    if (!user) throw new Error(t('You need to be logged in.'));
    return user;
  };

  /**
   * Rewrites a person's list of shown badges with the changes that wait. The newest list is read
   * first and everything else in it is kept. If it can't be read, nothing is written: a list made
   * from half an answer would erase the rest.
   */
  async function saveShown(me: string): Promise<void> {
    if (saving.has(me)) return;
    saving.add(me);
    const redraw = () => queryClient.setQueriesData({ queryKey: personKey(me) }, () => personBadges(me));
    try {
      for (let batch = waiting.get(me) ?? []; batch.length; batch = waiting.get(me) ?? []) {
        waiting.set(me, []);
        const changes = batch.map(({ change }) => change);
        let failure: { cause: unknown } | undefined;
        try {
          if (Date.now() - (readAt.get(me) ?? 0) > FRESH_MS) {
            let answers = 0;
            rememberBadgeEvents(await queryRelays(nostr, relays, listFilters(me), AbortSignal.timeout(10_000), { onAnswer: () => { answers++; } }));
            const { list, legacy } = shownLists(me);
            if (!answers || (!list && !legacy && answers * 2 < relays.length)) throw new Error(t("Couldn't load. Try again."));
            readAt.set(me, Date.now());
          }
          const { list, legacy } = shownLists(me);
          const before = parseShownBadges(list ?? legacy);
          const after = changes.reduce((shown, change) => change(shown), before);
          if (JSON.stringify(after) !== JSON.stringify(before)) {
            const rest = (event: NostrEvent | undefined) => otherListTags(event).filter(([name]) => name !== 'd');
            // Always later than the list it replaces, also within the same second.
            const at = (event: NostrEvent | undefined) => Math.max(nowSeconds(), (event?.created_at ?? 0) + 1);
            const saved = await publish({ kind: PROFILE_BADGES, content: '', tags: shownBadgeTags(after, rest(list)), created_at: at(list) });
            rememberBadgeEvents([saved]);
            // The older form is kept in step where the person has one.
            if (legacy) {
              await publish({
                kind: LEGACY_PROFILE_BADGES, content: '', created_at: at(legacy),
                tags: [['d', LEGACY_PROFILE_BADGES_ID], ...shownBadgeTags(after, rest(legacy))],
              }).then(event => rememberBadgeEvents([event]), (error: unknown) => console.warn('The older badge list was not updated', error));
            }
            keepOwnBadges(me);
          }
        } catch (cause) {
          failure = { cause };
        }
        dropChanges(me, changes);
        redraw();
        for (const { done, failed } of batch) if (failure) failed(failure.cause); else done();
      }
    } finally {
      saving.delete(me);
    }
  }

  return {
    /** Publish a new badge, or a new version of one with the same identifier. */
    async save(badge: BadgeDraft) {
      signedIn();
      const tags = [['d', badge.identifier], ['name', badge.name]];
      if (badge.description) tags.push(['description', badge.description]);
      if (badge.image) tags.push(badge.imageSize ? ['image', badge.image, badge.imageSize] : ['image', badge.image]);
      if (badge.thumb) tags.push(badge.thumbSize ? ['thumb', badge.thumb, badge.thumbSize] : ['thumb', badge.thumb]);
      tags.push(['alt', `Badge: ${badge.name}`]);
      const before = knownBadges(user?.pubkey).find(known => known.identifier === badge.identifier)?.event.created_at ?? 0;
      const event = await publish({ kind: BADGE_DEFINITION, content: '', tags, created_at: Math.max(nowSeconds(), before + 1) });
      rememberBadgeEvents([event]);
      await refresh();
      return event;
    },
    /** Give a badge to people. One signed award names them all. */
    async award(badge: Badge, recipients: readonly string[]) {
      const me = signedIn();
      if (badge.pubkey !== me.pubkey) throw new Error(t('Only the person who made a badge can award it.'));
      const people = [...new Set(recipients)].filter(pubkey => HEX64.test(pubkey));
      if (!people.length) throw new Error(t('Choose at least one person.'));
      const hint = articleRelayHints(config.relayMetadata.relays.filter(relay => relay.write).map(relay => relay.url))[0];
      const event = await publish({
        kind: BADGE_AWARD,
        content: '',
        tags: [['a', badgeCoordinate(badge.pubkey, badge.identifier)], ...people.map(pubkey => hint ? ['p', pubkey, hint] : ['p', pubkey]),
          ['alt', `Badge award: ${badge.name}`]],
      });
      rememberBadgeEvents([event]);
      await refresh();
      return event;
    },
    /** Ask relays to remove a badge. Awards already given stay signed, but point at nothing. */
    async remove(badge: Badge) {
      const me = signedIn();
      if (badge.pubkey !== me.pubkey) throw new Error(t('You can only delete your own badges.'));
      const event = await publish({
        kind: 5,
        content: '',
        tags: [['a', badgeCoordinate(badge.pubkey, badge.identifier)], ['e', badge.event.id], ['k', String(BADGE_DEFINITION)]],
      });
      rememberBadgeEvents([event]);
      await refresh();
    },
    /** Change which badges the profile shows. It is seen at once, and undone if it can't be saved. */
    async changeShown(change: ChangeShown) {
      const { pubkey: me } = signedIn();
      addChange(me, change);
      queryClient.setQueriesData({ queryKey: personKey(me) }, () => personBadges(me));
      await new Promise<void>((done, failed) => {
        waiting.set(me, [...waiting.get(me) ?? [], { change, done, failed }]);
        void saveShown(me);
      });
    },
  };
}
