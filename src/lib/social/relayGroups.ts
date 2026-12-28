/**
 * Relay-based groups (NIP-29): chats hosted by a relay that enforces who may write (and, for
 * private groups, read). The same groups 0xchat, Flotilla and other apps show. A group is its id
 * plus the relay that hosts it; its name and members are published by the relay itself.
 */
import type { NostrEvent } from '@nostrify/nostrify';

import { normalizeSecureRelayUrl, sanitizeUrl } from '@/lib/sanitize';

export const GROUP_CHAT = 9;
export const GROUP_PUT_USER = 9000;
export const GROUP_REMOVE_USER = 9001;
export const GROUP_EDIT = 9002;
export const GROUP_DELETE_EVENT = 9005;
export const GROUP_CREATE = 9007;
export const GROUP_DELETE = 9008;
export const GROUP_INVITE = 9009;
export const GROUP_JOIN = 9021;
export const GROUP_LEAVE = 9022;
export const GROUP_META = 39000;
export const GROUP_ADMINS = 39001;
export const GROUP_MEMBERS = 39002;
/** NIP-51: the groups a person keeps. */
export const GROUP_LIST = 10009;

/** Relays known to host groups, offered for browsing and for new groups. */
export const GROUP_RELAYS = ['wss://groups.0xchat.com/', 'wss://relay.groups.nip29.com/', 'wss://groups.fiatjaf.com/'];

export interface GroupRef {
  id: string;
  relay: string;
  /** As saved in the person's list: shown until the relay answers. */
  name?: string;
}

export interface RelayGroup extends GroupRef {
  name: string;
  picture?: string;
  about?: string;
  /** Only members read. */
  isPrivate: boolean;
  /** Only members write. */
  restricted: boolean;
  /** Join requests are ignored without an invite code. */
  closed: boolean;
  createdAt: number;
  /** The relay's own tags for it, so an edit keeps what this app doesn't show. */
  tags: string[][];
}

const tag = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1];
const has = (event: NostrEvent, name: string) => event.tags.some(([key]) => key === name);

const GROUP_ID = /^[a-zA-Z0-9_\-.]{1,128}$/;

export function isGroupId(value: string | undefined): value is string {
  return !!value && GROUP_ID.test(value);
}

export function groupRelay(value: string | undefined): string | undefined {
  return value ? normalizeSecureRelayUrl(value.includes('://') ? value : `wss://${value}`) : undefined;
}

export function parseGroup(event: NostrEvent, relay: string): RelayGroup | undefined {
  const id = tag(event, 'd');
  if (event.kind !== GROUP_META || !isGroupId(id)) return undefined;
  const name = tag(event, 'name')?.trim();
  return {
    id,
    relay,
    name: name ? name.slice(0, 80) : id,
    picture: sanitizeUrl(tag(event, 'picture')),
    about: tag(event, 'about')?.trim().slice(0, 600) || undefined,
    isPrivate: has(event, 'private'),
    restricted: has(event, 'restricted'),
    closed: has(event, 'closed'),
    createdAt: event.created_at,
    tags: event.tags,
  };
}

/** Pubkeys of a 39001 (admins) or 39002 (members) list. */
export function groupPeople(event: NostrEvent | undefined): string[] {
  return event ? [...new Set(event.tags.filter(([key, value]) => key === 'p' && /^[0-9a-f]{64}$/.test(value ?? '')).map(([, value]) => value))] : [];
}

/** The groups in a person's 10009 list. */
export function parseGroupList(event: NostrEvent | undefined): GroupRef[] {
  if (!event) return [];
  const seen = new Set<string>();
  const groups: GroupRef[] = [];
  for (const [key, id, hint, name] of event.tags) {
    const relay = groupRelay(hint);
    if (key !== 'group' || !isGroupId(id) || !relay || seen.has(groupKey({ id, relay }))) continue;
    seen.add(groupKey({ id, relay }));
    groups.push({ id, relay, name: name?.trim().slice(0, 80) || undefined });
  }
  return groups;
}

export const groupKey = (group: Pick<GroupRef, 'id' | 'relay'>) => `${group.relay}'${group.id}`;

/** The relay as it reads in a page address: its host (and path), without wss://. */
export function relayParam(relay: string): string {
  return relay.replace(/^wss:\/\//, '').replace(/\/$/, '');
}

export function relayHost(relay: string): string {
  try {
    return new URL(relay).host;
  } catch {
    return relay;
  }
}

export function groupRoute(group: Pick<GroupRef, 'id' | 'relay'>, invite?: string): string {
  const path = `/social/groups/${encodeURIComponent(relayParam(group.relay))}/${encodeURIComponent(group.id)}`;
  return invite ? `${path}?invite=${encodeURIComponent(invite)}` : path;
}

/**
 * References to recent messages from others in this group, so the relay knows this one was
 * written there (the `previous` tag).
 */
export function previousTag(messages: NostrEvent[], me: string | undefined): string[][] {
  const recent = messages.filter((message) => message.pubkey !== me).slice(-3).map((message) => message.id.slice(0, 8));
  return recent.length ? [['previous', ...recent]] : [];
}

/** Whether `pubkey` is in the group now: the latest add or remove, else the lists. */
export function membership(events: NostrEvent[], pubkey: string | undefined, admins: string[], members: string[]): boolean {
  if (!pubkey) return false;
  const latest = events
    .filter((event) => (event.kind === GROUP_PUT_USER || event.kind === GROUP_REMOVE_USER) && event.tags.some(([key, value]) => key === 'p' && value === pubkey))
    .sort((a, b) => b.created_at - a.created_at)[0];
  if (latest) return latest.kind === GROUP_PUT_USER;
  return admins.includes(pubkey) || members.includes(pubkey);
}

/** A new group's id: short, random, and safe in any address. */
export function newGroupId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Every detail of an edited group. The relay replaces them all, so pictures, subgroups and
 * whatever else it had go along. `public` and `open` are what older relays read.
 */
export function groupEditTags(group: RelayGroup, { name, about, open }: { name: string; about: string; open: boolean }): string[][] {
  const replaced = new Set(['d', 'name', 'about', 'closed', 'open', 'public', 'client', 'alt']);
  return [
    ['h', group.id],
    ['name', name],
    ...(about ? [['about', about]] : []),
    ...group.tags.filter(([key]) => !replaced.has(key)),
    ...(group.isPrivate ? [] : [['public']]),
    [open ? 'open' : 'closed'],
  ];
}

/** Messages without the deleted ones: by their author (kind 5), or by an admin (kind 9005, which the relay checks). */
export function withoutDeleted(events: readonly NostrEvent[]): NostrEvent[] {
  const byAdmins = new Set<string>();
  const byAuthors = new Set<string>();
  for (const event of events) {
    if (event.kind !== 5 && event.kind !== GROUP_DELETE_EVENT) continue;
    for (const [key, id] of event.tags) {
      if (key === 'e') (event.kind === 5 ? byAuthors : byAdmins).add(event.kind === 5 ? `${event.pubkey}:${id}` : id);
    }
  }
  return events.filter((event) => event.kind === GROUP_CHAT && !byAdmins.has(event.id) && !byAuthors.has(`${event.pubkey}:${event.id}`));
}
