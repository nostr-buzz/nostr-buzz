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
  type Badge, BADGE_AWARD, type BadgeAward, badgeCoordinate, BADGE_DEFINITION, latestBadges, LEGACY_PROFILE_BADGES,
  LEGACY_PROFILE_BADGES_ID, otherListTags, parseAward, parseBadgeCoordinate, parseShownBadges, PROFILE_BADGES,
  type ShownBadge, shownBadgeTags,
} from '@/lib/social/badges';
import { queryRelays } from '@/lib/social/queryRelays';

const HEX64 = /^[0-9a-f]{64}$/;
const KEY = ['social', 'badges'] as const;

/** Where badges are read: the reading relays, plus the writing relays for the user's own. */
function useBadgeRelays(hints: readonly string[] = []): string[] {
  const social = useSocialRelays(true);
  const hintKey = JSON.stringify(hints);
  return useMemo(() => uniqueRelays([...social, ...articleRelayHints(JSON.parse(hintKey) as string[])]), [social, hintKey]);
}

/** The definitions behind a set of coordinates. Each is asked of its own issuer only. */
async function fetchBadges(query: (filters: NostrFilter[]) => Promise<NostrEvent[]>, coordinates: Iterable<string>): Promise<Map<string, Badge>> {
  const byIssuer = new Map<string, Set<string>>();
  for (const coordinate of coordinates) {
    const parsed = parseBadgeCoordinate(coordinate);
    if (!parsed) continue;
    const wanted = byIssuer.get(parsed.pubkey) ?? new Set<string>();
    wanted.add(parsed.identifier);
    byIssuer.set(parsed.pubkey, wanted);
  }
  if (!byIssuer.size) return new Map();
  const filters = [...byIssuer].slice(0, 60).map(([pubkey, identifiers]) =>
    ({ kinds: [BADGE_DEFINITION], authors: [pubkey], '#d': [...identifiers].slice(0, 100) }));
  const events = await query(filters);
  return new Map(latestBadges(events).map(badge => [badgeCoordinate(badge.pubkey, badge.identifier), badge]));
}

/** One badge, by its issuer and identifier. */
export function useBadge(pubkey: string, identifier: string, hints: readonly string[] = []) {
  const { nostr } = useNostr();
  const relays = useBadgeRelays(hints);
  return useQuery({
    queryKey: [...KEY, 'one', pubkey, identifier, relays],
    enabled: HEX64.test(pubkey) && !!identifier,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const events = await queryRelays(nostr, relays, [{ kinds: [BADGE_DEFINITION], authors: [pubkey], '#d': [identifier] }], signal);
      return latestBadges(events.filter(event => event.pubkey === pubkey)).find(badge => badge.identifier === identifier) ?? null;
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
      const events = await queryRelays(nostr, relays, [{ kinds: [BADGE_DEFINITION], authors: [pubkey], limit: 200 }], signal);
      return latestBadges(events.filter(event => event.pubkey === pubkey));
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
      const events = await queryRelays(nostr, relays, [{ kinds: [BADGE_AWARD], authors: [issuer], '#a': [coordinate], limit: 500 }], signal);
      const awards = events.flatMap(event => parseAward(event) ?? []).filter(award => award.coordinate === coordinate)
        .sort((a, b) => b.event.created_at - a.event.created_at);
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
  const relays = useBadgeRelays();
  const blocked = useBlockedSet();
  const query = useQuery({
    queryKey: [...KEY, 'person', pubkey ?? '', relays],
    enabled: !!pubkey && HEX64.test(pubkey),
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      if (!pubkey) return { list: undefined, legacy: undefined, received: [] as Omit<ReceivedBadge, 'shown'>[], shown: [] as ShownBadge[] };
      const ask = (filters: NostrFilter[]) => queryRelays(nostr, relays, filters, signal);
      const events = await ask([
        { kinds: [PROFILE_BADGES], authors: [pubkey], limit: 1 },
        { kinds: [LEGACY_PROFILE_BADGES], authors: [pubkey], '#d': [LEGACY_PROFILE_BADGES_ID], limit: 1 },
        { kinds: [BADGE_AWARD], '#p': [pubkey], limit: 300 },
      ]);
      const newest = (kind: number) => events.filter(event => event.kind === kind && event.pubkey === pubkey)
        .sort((a, b) => b.created_at - a.created_at)[0];
      const list = newest(PROFILE_BADGES);
      const legacy = newest(LEGACY_PROFILE_BADGES);
      const shown = parseShownBadges(list ?? legacy);

      const awards = new Map<string, BadgeAward>();
      const consider = (event: NostrEvent) => {
        const award = parseAward(event);
        if (award?.recipients.includes(pubkey)) awards.set(event.id, award);
      };
      events.forEach(consider);
      // A shown badge may point at an award these relays did not return for the `#p` search.
      const missing = shown.map(item => item.awardId).filter(id => !awards.has(id));
      if (missing.length) (await ask([{ kinds: [BADGE_AWARD], ids: missing.slice(0, 200) }])).forEach(consider);

      const badges = await fetchBadges(ask, [...awards.values()].map(award => award.coordinate));
      // One row per badge: the award the profile points at, else the earliest one.
      const chosen = new Map<string, BadgeAward>();
      const pinned = new Map(shown.map(item => [item.coordinate, item.awardId]));
      for (const award of [...awards.values()].sort((a, b) => a.event.created_at - b.event.created_at)) {
        const known = chosen.get(award.coordinate);
        if (!known || pinned.get(award.coordinate) === award.event.id) chosen.set(award.coordinate, award);
      }
      const received = [...chosen].flatMap(([coordinate, award]) => {
        const badge = badges.get(coordinate);
        return badge ? [{ badge, award, coordinate }] : [];
      }).sort((a, b) => b.award.event.created_at - a.award.event.created_at);
      return { list, legacy, received, shown };
    },
  });

  return useMemo(() => {
    const data = query.data;
    const visible = (data?.received ?? []).filter(item => !blocked.has(item.badge.pubkey));
    const byCoordinate = new Map(visible.map(item => [item.coordinate, item]));
    // Only a pair whose award is real is shown, in the owner's order.
    const shown: ReceivedBadge[] = (data?.shown ?? []).flatMap(({ coordinate, awardId }) => {
      const item = byCoordinate.get(coordinate);
      return item && item.award.event.id === awardId ? [{ ...item, shown: true }] : [];
    });
    // The app's own supporter badge is shown as soon as it is awarded: its owner earned it by
    // supporting nostr.buzz, and nobody else can give it. Every other badge waits to be accepted.
    const supporter = byCoordinate.get(SUPPORTER_BADGE);
    if (pubkey && supporter && !shown.some(item => item.coordinate === SUPPORTER_BADGE) && isSupporterAward(supporter.award.event, pubkey)) {
      shown.push({ ...supporter, shown: true });
    }
    const shownSet = new Set(shown.map(item => item.coordinate));
    const pending: ReceivedBadge[] = visible.filter(item => !shownSet.has(item.coordinate)).map(item => ({ ...item, shown: false }));
    return { shown, pending, list: data?.list, legacy: data?.legacy, isLoading: query.isLoading, isError: query.isError };
  }, [query.data, query.isLoading, query.isError, blocked, pubkey]);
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

/** Create and edit badges, give them to people, and choose which ones a profile shows. */
export function useBadgeActions() {
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const { mutateAsync: publish } = useNostrPublish();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const signedIn = () => {
    if (!user) throw new Error(t('You need to be logged in.'));
    return user;
  };

  return {
    /** Publish a new badge, or a new version of one with the same identifier. */
    async save(badge: BadgeDraft) {
      signedIn();
      const tags = [['d', badge.identifier], ['name', badge.name]];
      if (badge.description) tags.push(['description', badge.description]);
      if (badge.image) tags.push(badge.imageSize ? ['image', badge.image, badge.imageSize] : ['image', badge.image]);
      if (badge.thumb) tags.push(badge.thumbSize ? ['thumb', badge.thumb, badge.thumbSize] : ['thumb', badge.thumb]);
      tags.push(['alt', `Badge: ${badge.name}`]);
      const event = await publish({ kind: BADGE_DEFINITION, content: '', tags });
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
      await refresh();
      return event;
    },
    /** Ask relays to remove a badge. Awards already given stay signed, but point at nothing. */
    async remove(badge: Badge) {
      const me = signedIn();
      if (badge.pubkey !== me.pubkey) throw new Error(t('You can only delete your own badges.'));
      await publish({
        kind: 5,
        content: '',
        tags: [['a', badgeCoordinate(badge.pubkey, badge.identifier)], ['e', badge.event.id], ['k', String(BADGE_DEFINITION)]],
      });
      await refresh();
    },
    /** Rewrite the list of shown badges, keeping the older form in step where the person has one. */
    async saveShown(shown: readonly ShownBadge[], list: NostrEvent | undefined, legacy: NostrEvent | undefined) {
      signedIn();
      await publish({
        kind: PROFILE_BADGES,
        content: '',
        tags: shownBadgeTags(shown, otherListTags(list).filter(([name]) => name !== 'd')),
      });
      if (legacy) {
        const kept = otherListTags(legacy).filter(([name]) => name !== 'd');
        await publish({ kind: LEGACY_PROFILE_BADGES, content: '', tags: [['d', LEGACY_PROFILE_BADGES_ID], ...shownBadgeTags(shown, kept)] });
      }
      await refresh();
    },
  };
}
