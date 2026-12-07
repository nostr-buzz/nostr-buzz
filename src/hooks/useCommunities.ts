import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useMemo } from 'react';

import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useEditOwnList, useOwnList } from '@/hooks/useLists';
import { acceptSocialEvent, useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { GLOBAL_RELAYS, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import {
  approvalTemplate,
  approvedIds,
  COMMUNITIES_LIST,
  COMMUNITY,
  COMMUNITY_APPROVAL,
  type Community,
  communityTags,
  isCommunityPost,
  joinedAddresses,
  newCommunityId,
  parseCommunity,
  parseCommunityAddress,
} from '@/lib/social/communities';
import { latestByAddress } from '@/lib/social/lists';
import { COMMENT, NOTE } from '@/lib/social/notes';
import { queryRelays } from '@/lib/social/queryRelays';

const communityKey = (pubkey: string, d: string) => ['social', 'community', pubkey, d] as const;
const MAX_JOINED = 100;

function useCommunityRelays(extra: readonly string[] = []) {
  const social = useSocialRelays();
  const key = JSON.stringify(extra);
  return useMemo(() => uniqueRelays([...(JSON.parse(key) as string[]), ...social, ...GLOBAL_RELAYS]), [key, social]);
}

/** One community, from its owner only: the `d` tag alone is no proof of who made it. */
export function useCommunity(pubkey: string | undefined, d: string | undefined, hints: string[] = []) {
  const { nostr } = useNostr();
  const relays = useCommunityRelays(hints);
  return useQuery<Community | null>({
    queryKey: communityKey(pubkey ?? '', d ?? ''),
    enabled: !!pubkey && !!d,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      if (!pubkey || !d) return null;
      const events = await queryRelays(nostr, relays, [{ kinds: [COMMUNITY], authors: [pubkey], '#d': [d], limit: 5 }], signal);
      const latest = latestByAddress(events.filter(event => event.pubkey === pubkey && verifyEvent(event)))[0];
      return latest ? parseCommunity(latest) : null;
    },
  });
}

/** The communities the account joined (NIP-51 kind 10004), the latest joined first. */
export function useJoinedCommunities() {
  const { nostr } = useNostr();
  const list = useOwnList(COMMUNITIES_LIST);
  const addresses = useMemo(() => joinedAddresses(list.data).slice(-MAX_JOINED), [list.data]);
  const relays = useCommunityRelays();
  const definitions = useQuery({
    queryKey: ['social', 'communities', addresses],
    enabled: addresses.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const parts = addresses.flatMap(address => {
        const part = parseCommunityAddress(address);
        return part ? [part] : [];
      });
      const events = await queryRelays(nostr, relays, parts.map(({ pubkey, d }) => ({ kinds: [COMMUNITY], authors: [pubkey], '#d': [d], limit: 2 })), signal);
      const found = new Map(latestByAddress(events.filter(event => verifyEvent(event))).flatMap(event => {
        const community = parseCommunity(event);
        return community ? [[community.address, community] as const] : [];
      }));
      return [...addresses].reverse().flatMap(address => found.get(address) ?? []);
    },
  });
  return {
    addresses,
    communities: definitions.data ?? [],
    isLoading: list.isLoading || (addresses.length > 0 && definitions.isLoading),
  };
}

/** Join or leave a community: one item of the account's communities list. */
export function useJoinCommunity() {
  const edit = useEditOwnList(COMMUNITIES_LIST);
  return useMutation({
    mutationFn: ({ address, join }: { address: string; join: boolean }) => edit.mutateAsync({ item: ['a', address], add: join }),
  });
}

export interface DiscoveredCommunity {
  community: Community;
  /** People who posted in it lately. */
  people: number;
}

/** Communities on the big relays, the liveliest first. */
export function useDiscoverCommunities() {
  const { nostr } = useNostr();
  const relays = useCommunityRelays();
  const blocked = useBlockedSet();
  const query = useQuery({
    queryKey: ['social', 'discover-communities', relays],
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const events = await queryRelays(nostr, relays, [
        { kinds: [COMMUNITY], limit: 300 },
        // Recent posts in any community, to see which ones are alive.
        { kinds: [COMMENT], '#K': [String(COMMUNITY)], limit: 500 },
      ], signal);
      const posters = new Map<string, Set<string>>();
      for (const event of events) {
        if (event.kind !== COMMENT) continue;
        const address = event.tags.find(([name, value]) => name === 'A' && parseCommunityAddress(value))?.[1];
        if (!address) continue;
        const people = posters.get(address) ?? new Set<string>();
        people.add(event.pubkey);
        posters.set(address, people);
      }
      return latestByAddress(events.filter(event => event.kind === COMMUNITY)).flatMap((event): DiscoveredCommunity[] => {
        const community = parseCommunity(event);
        // A name and a word about it, or a picture: empty test communities stay out.
        if (!community || (!community.description && !community.image)) return [];
        return [{ community, people: posters.get(community.address)?.size ?? 0 }];
      }).sort((a, b) => b.people - a.people || b.community.event.created_at - a.community.event.created_at);
    },
  });
  const communities = useMemo(() => (query.data ?? []).filter(item => !blocked.has(item.community.pubkey)), [query.data, blocked]);
  return { ...query, communities };
}

/**
 * A community's posts, newest first, and which of them its moderators approved. Approvals carry
 * the post inside, so approved posts older than the live window still show.
 */
export function useCommunityFeed(community: Community | null | undefined) {
  const relays = useCommunityRelays(community?.relays);
  const address = community?.address;
  const live = useLiveSocialEvents(relays, address ? [{ kinds: [NOTE, COMMENT], '#a': [address], limit: 300 }] : [], 2000);
  const approvalEvents = useLiveSocialEvents(relays, community
    ? [{ kinds: [COMMUNITY_APPROVAL], authors: community.moderators, '#a': [community.address], limit: 500 }]
    : [], 2000);
  const approvals = useUndeleted(approvalEvents.events, relays);
  const approved = useMemo(() => community ? approvedIds(approvals, community) : new Set<string>(), [approvals, community]);

  const merged = useMemo(() => {
    if (!address) return [];
    const byId = new Map<string, NostrEvent>();
    for (const event of live.events) if (isCommunityPost(event, address)) byId.set(event.id, event);
    for (const approval of approvals) {
      try {
        const post = JSON.parse(approval.content) as NostrEvent;
        if (post && typeof post.id === 'string' && !byId.has(post.id) && approved.has(post.id) && isCommunityPost(post, address) && verifyEvent(post)) byId.set(post.id, post);
      } catch {
        // An approval without the post inside: the post itself comes from the live query.
      }
    }
    return [...byId.values()].sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
  }, [address, live.events, approvals, approved]);
  const posts = useVisible(useUndeleted(merged, relays));
  // What moderators post themselves needs no one's approval.
  const approvedPosts = useMemo(() => {
    if (!community) return approved;
    const moderators = new Set(community.moderators);
    const all = new Set(approved);
    for (const post of posts) if (moderators.has(post.pubkey)) all.add(post.id);
    return all;
  }, [approved, posts, community]);
  return {
    posts,
    approved: approvedPosts,
    /** Its moderators approve posts: only approved ones are the community's. */
    moderated: approved.size > 0,
    isLoading: live.isLoading,
    approvalsLoading: approvalEvents.isLoading,
  };
}

/** A moderator approves a post for the community (kind 4550). */
export function useApprovePost() {
  const { nostr } = useNostr();
  const { mutateAsync: publish } = useNostrPublish();
  return useMutation({
    mutationFn: async ({ community, post }: { community: Community; post: NostrEvent }) => {
      const event = await publish(approvalTemplate(community, post));
      if (verifyEvent(event)) acceptSocialEvent(nostr, event);
      return event;
    },
  });
}

/** Make a community, or change its name, about and picture. The owner is its first moderator. */
export function useSaveCommunity() {
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ community, name, description, image }: { community?: Community; name: string; description: string; image?: string }) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (community && community.pubkey !== user.pubkey) throw new Error(t('Only its owner can change a community.'));
      const d = community?.d ?? newCommunityId(name);
      const previous = community?.event.tags ?? [['p', user.pubkey, '', 'moderator']];
      const event = await publish({ kind: COMMUNITY, content: community?.event.content ?? '', tags: communityTags(previous, { d, name, description, image }) });
      const saved = parseCommunity(event);
      if (!saved) throw new Error(t('Could not save the community'));
      queryClient.setQueryData(communityKey(user.pubkey, d), saved);
      void queryClient.invalidateQueries({ queryKey: ['social', 'discover-communities'] });
      return saved;
    },
  });
}
