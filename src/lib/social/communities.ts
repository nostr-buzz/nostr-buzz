/**
 * Moderated communities (NIP-72). A community is an addressable kind 34550 event by its owner,
 * naming its moderators. Posts are NIP-22 comments (kind 1111) scoped to it with `A`/`a` tags
 * (older clients used kind 1 with an `a` tag). Moderators approve posts with kind 4550. People
 * keep the communities they joined in a NIP-51 list (kind 10004).
 */
import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { COMMENT, NOTE, isReply } from '@/lib/social/notes';
import { isProtected } from '@/lib/social/postKinds';
import { sanitizeUrl } from '@/lib/sanitize';

export const COMMUNITY = 34550;
export const COMMUNITY_APPROVAL = 4550;
export const COMMUNITIES_LIST = 10004;

const HEX = /^[0-9a-f]{64}$/;
const MAX_NAME = 60;
const MAX_ABOUT = 500;

export interface Community {
  /** `34550:<owner>:<d>`. */
  address: string;
  pubkey: string;
  d: string;
  name: string;
  description?: string;
  image?: string;
  /** The owner first, then the moderators it names. Only their approvals count. */
  moderators: string[];
  /** Relays it names for posts and approvals. */
  relays: string[];
  event: NostrEvent;
}

const tagValue = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1]?.trim() || undefined;

/** A community address split into its parts, if it is one. */
export function parseCommunityAddress(address: string | undefined): { pubkey: string; d: string } | undefined {
  const match = address?.match(/^34550:([0-9a-f]{64}):(.+)$/);
  return match ? { pubkey: match[1], d: match[2] } : undefined;
}

export const communityAddress = (pubkey: string, d: string) => `${COMMUNITY}:${pubkey}:${d}`;

export function parseCommunity(event: NostrEvent): Community | null {
  if (event.kind !== COMMUNITY || !HEX.test(event.pubkey)) return null;
  const d = event.tags.find(([name]) => name === 'd')?.[1];
  if (!d) return null;
  const moderators = new Set([event.pubkey]);
  for (const [name, pubkey, , role] of event.tags) {
    if (name === 'p' && pubkey && HEX.test(pubkey) && (role === undefined || role === '' || role.toLowerCase() === 'moderator')) moderators.add(pubkey);
  }
  const relays = [...new Set(event.tags.flatMap(([name, url]) => {
    const safe = name === 'relay' && url && /^wss:\/\//i.test(url.trim()) ? url.trim() : undefined;
    return safe ? [safe] : [];
  }))].slice(0, 4);
  return {
    address: communityAddress(event.pubkey, d),
    pubkey: event.pubkey,
    d,
    name: (tagValue(event, 'name') ?? d).slice(0, MAX_NAME),
    description: tagValue(event, 'description')?.slice(0, MAX_ABOUT),
    image: sanitizeUrl(tagValue(event, 'image')),
    moderators: [...moderators],
    relays,
    event,
  };
}

/** A community's page, at its naddr like every other Nostr address in the app. */
export const communityRoute = (community: Pick<Community, 'pubkey' | 'd' | 'relays'>) =>
  `/${nip19.naddrEncode({ kind: COMMUNITY, pubkey: community.pubkey, identifier: community.d, relays: community.relays.slice(0, 2) })}`;

/** The community a post was made in (its address), if any. */
export function postCommunity(event: NostrEvent): string | undefined {
  const name = event.kind === COMMENT ? 'A' : event.kind === NOTE ? 'a' : undefined;
  const address = name && event.tags.find(([key, value]) => key === name && value?.startsWith(`${COMMUNITY}:`))?.[1];
  return address && parseCommunityAddress(address) ? address : undefined;
}

/** A post at the top of a community, not a reply inside it. */
export function isCommunityPost(event: NostrEvent, address: string): boolean {
  if (event.kind === NOTE) return !isReply(event) && event.tags.some(([name, value]) => name === 'a' && value === address);
  if (event.kind !== COMMENT) return false;
  return event.tags.some(([name, value]) => name === 'A' && value === address)
    && event.tags.some(([name, value]) => name === 'a' && value === address)
    && !event.tags.some(([name]) => name === 'e');
}

/** NIP-22 tags of a new post in a community: both scopes point at the community. */
export function communityPostTags(community: Community): string[][] {
  const relay = community.relays[0] ?? '';
  return [
    ['A', community.address, relay],
    ['a', community.address, relay],
    ['P', community.pubkey],
    ['p', community.pubkey],
    ['K', String(COMMUNITY)],
    ['k', String(COMMUNITY)],
  ];
}

/** NIP-22 tags of a reply inside a community: the community above, the post answered below. */
export function communityReplyTags(address: string, parent: NostrEvent): string[][] {
  const owner = parseCommunityAddress(address)?.pubkey;
  return [
    ['A', address],
    ...(owner ? [['P', owner]] : []),
    ['K', String(COMMUNITY)],
    ['e', parent.id, '', parent.pubkey],
    ['p', parent.pubkey],
    ['k', String(parent.kind)],
  ];
}

/** A moderator's approval of a post (kind 4550), with the post itself inside. */
export function approvalTemplate(community: Community, post: NostrEvent) {
  return {
    kind: COMMUNITY_APPROVAL,
    // A protected post (NIP-70) is named, never copied.
    content: isProtected(post) ? '' : JSON.stringify(post),
    tags: [['a', community.address], ['e', post.id], ['p', post.pubkey], ['k', String(post.kind)]],
  };
}

/** Post ids approved by the community's moderators. */
export function approvedIds(approvals: readonly NostrEvent[], community: Community): Set<string> {
  const moderators = new Set(community.moderators);
  const ids = new Set<string>();
  for (const approval of approvals) {
    if (approval.kind !== COMMUNITY_APPROVAL || !moderators.has(approval.pubkey)) continue;
    if (!approval.tags.some(([name, value]) => name === 'a' && value === community.address)) continue;
    for (const [name, id] of approval.tags) if (name === 'e' && id && HEX.test(id)) ids.add(id);
  }
  return ids;
}

/** Tags of a community definition with a new name, about and picture; moderators and other tags stay. */
export function communityTags(previous: readonly string[][], { d, name, description, image }: {
  d: string;
  name: string;
  description?: string;
  image?: string;
}): string[][] {
  const kept = previous.filter(([key]) => !['d', 'name', 'description', 'image', 'alt'].includes(key));
  return [
    ['d', d],
    ['name', name.trim().slice(0, MAX_NAME)],
    ...(description?.trim() ? [['description', description.trim().slice(0, MAX_ABOUT)]] : []),
    ...(image ? [['image', image]] : []),
    ...kept,
    ['alt', `Community: ${name.trim().slice(0, MAX_NAME)}`],
  ];
}

/** An address for a new community: its name, readable in links, and a few random letters. */
export function newCommunityId(name: string): string {
  const slug = name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(3)), byte => byte.toString(16).padStart(2, '0')).join('');
  return slug ? `${slug}-${suffix}` : suffix;
}

/** Community addresses in a communities list (kind 10004), in list order. */
export function joinedAddresses(list: NostrEvent | null | undefined): string[] {
  if (!list) return [];
  return [...new Set(list.tags.flatMap(([name, value]) => name === 'a' && parseCommunityAddress(value) ? [value] : []))];
}
