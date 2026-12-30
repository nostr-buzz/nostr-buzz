import type { NostrEvent } from '@nostrify/nostrify';
import { base64 } from '@scure/base';
import { finalizeEvent, generateSecretKey, getPublicKey, nip19, nip44 } from 'nostr-tools';
import { z } from 'zod';

import { uniqueRelays } from '@/lib/dm/relays';
import { DM_KIND } from '@/lib/dm/types';
import type { Right } from '@/lib/groups/roles';
import { type GroupTopic, topicsSchema } from '@/lib/groups/topics';
import { privateStore } from '@/lib/privateStore';

/**
 * nostr.buzz groups with their own npub.
 *
 * - identity key: the group's permanent npub. Held by admins; signs the group state.
 * - epoch key: shared with all members (via NIP-17 invites). Messages are gift-wrapped
 *   to the epoch pubkey, so every member can read them. Removing a member rotates it.
 * - state: kind 30078 (d = "nostr-buzz-group") signed by the identity key, content
 *   NIP-44 encrypted between the identity key and the current epoch key.
 */

export const GROUP_STATE_KIND = 30078;
export const GROUP_STATE_D = 'nostr-buzz-group';
/** The most people a group holds: its state stays small enough for every relay. */
export const MAX_GROUP_MEMBERS = 500;
/** Older versions of the app refuse a longer member list, so the rest goes beside it. */
const LISTED_MEMBERS = 200;
export const GROUP_INVITE_TAG = 'buzz-group-invite';
/** Posted in a group by someone who joined with an invite link. */
export const GROUP_JOIN_TAG = 'buzz-group-join';
export const GROUP_JOIN_CONTENT = '👋 joined the group';

export function isGroupJoin(message: { tags: string[][] }): boolean {
  return message.tags.some(([name, value]) => name === 't' && value === GROUP_JOIN_TAG);
}

/**
 * Invite link: /join/<group npub>#k=<epoch secret>&n=<name>&r=<relay>…
 * The key lives in the URL fragment, which browsers never send to servers.
 */
export function buildInviteLink(origin: string, keys: GroupKeys): string {
  const params = new URLSearchParams();
  params.set('k', keys.epochs[keys.current].secret);
  if (keys.name) params.set('n', keys.name);
  for (const relay of keys.relays.slice(0, 3)) params.append('r', relay);
  return `${origin}/join/${nip19.npubEncode(keys.id)}#${params.toString()}`;
}

export function parseInviteLink(npub: string | undefined, hash: string): GroupInvite | undefined {
  try {
    if (!npub) return undefined;
    const decoded = nip19.decode(npub);
    if (decoded.type !== 'npub') return undefined;
    const params = new URLSearchParams(hash.replace(/^#/, ''));
    const epochSecret = params.get('k') ?? '';
    if (!HEX64.test(epochSecret)) return undefined;
    return {
      groupId: decoded.data,
      epochSecret,
      epochPubkey: pubkeyOf(epochSecret),
      relays: uniqueRelays(params.getAll('r')).slice(0, 5),
      name: params.get('n')?.slice(0, 80) || undefined,
      createdAt: Math.floor(Date.now() / 1000),
    };
  } catch {
    return undefined;
  }
}

const HEX64 = /^[0-9a-f]{64}$/;

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function newKeypair(): { secret: string; pubkey: string } {
  const secret = generateSecretKey();
  return { secret: toHex(secret), pubkey: getPublicKey(secret) };
}

export function pubkeyOf(secretHex: string): string {
  return getPublicKey(fromHex(secretHex));
}

/* -------------------------------------------------------------------------- */
/*                                   Keyring                                  */
/* -------------------------------------------------------------------------- */

export interface GroupEpoch {
  secret: string;
  /** When this epoch was introduced (unix seconds). */
  since: number;
  /** When a newer epoch replaced it; later messages through it are ignored. */
  retiredAt?: number;
}

export interface GroupKeys {
  id: string;
  /** Identity secret: only admins have it. */
  identitySecret?: string;
  current: string;
  epochs: Record<string, GroupEpoch>;
  relays: string[];
  name?: string;
  /** As last seen in the state, so a chat opens in its topics before the relays answer. */
  topics?: GroupTopic[];
  joinedAt: number;
  leftAt?: number;
}

export type GroupKeyring = Record<string, GroupKeys>;

const epochSchema = z.object({ secret: z.string().regex(HEX64), since: z.number(), retiredAt: z.number().optional() });
const keysSchema = z.object({
  id: z.string().regex(HEX64),
  identitySecret: z.string().regex(HEX64).optional(),
  current: z.string().regex(HEX64),
  epochs: z.record(z.string(), epochSchema),
  relays: z.array(z.string()),
  name: z.string().optional(),
  topics: topicsSchema.optional().catch(undefined),
  joinedAt: z.number(),
  leftAt: z.number().optional(),
});
export const keyringSchema = z.record(z.string(), keysSchema);

const keyringKey = (pubkey: string) => `nostr-buzz:groups:${pubkey}`;

export function loadKeyring(pubkey: string | undefined): GroupKeyring {
  if (!pubkey) return {};
  try {
    const raw = privateStore.getItem(keyringKey(pubkey));
    if (raw) return keyringSchema.parse(JSON.parse(raw));
  } catch {
    // Corrupt storage: keys come back from the invites in DM history.
  }
  return {};
}

export function saveKeyring(pubkey: string, keyring: GroupKeyring) {
  try {
    privateStore.setItem(keyringKey(pubkey), JSON.stringify(keyring));
  } catch {
    // Storage blocked: invites in DM history still restore the keys.
  }
}

export function isActiveGroup(keys: GroupKeys | undefined): keys is GroupKeys {
  return !!keys && !keys.leftAt;
}

/* -------------------------------------------------------------------------- */
/*                                   Invites                                  */
/* -------------------------------------------------------------------------- */

export interface GroupInvite {
  groupId: string;
  epochSecret: string;
  epochPubkey: string;
  identitySecret?: string;
  relays: string[];
  name?: string;
  createdAt: number;
}

export function inviteTags(params: {
  groupId: string;
  epochSecret: string;
  identitySecret?: string;
  relays: string[];
  name: string;
}): string[][] {
  return [
    ['t', GROUP_INVITE_TAG],
    ['group', params.groupId],
    ['group-name', params.name],
    ['group-key', params.epochSecret],
    ...(params.identitySecret ? [['group-admin-key', params.identitySecret]] : []),
    ...params.relays.map((url) => ['relay', url]),
  ];
}

export function isGroupInvite(message: { tags: string[][] }): boolean {
  return message.tags.some(([name, value]) => name === 't' && value === GROUP_INVITE_TAG);
}

const tagValue = (tags: string[][], name: string) => tags.find(([n]) => n === name)?.[1];

export function parseInvite(message: { tags: string[][]; created_at: number }): GroupInvite | undefined {
  if (!isGroupInvite(message)) return undefined;
  const groupId = tagValue(message.tags, 'group');
  const epochSecret = tagValue(message.tags, 'group-key');
  if (!groupId || !HEX64.test(groupId) || !epochSecret || !HEX64.test(epochSecret)) return undefined;
  let identitySecret = tagValue(message.tags, 'group-admin-key');
  try {
    if (identitySecret && (!HEX64.test(identitySecret) || pubkeyOf(identitySecret) !== groupId)) identitySecret = undefined;
    return {
      groupId,
      epochSecret,
      epochPubkey: pubkeyOf(epochSecret),
      identitySecret,
      relays: uniqueRelays(message.tags.filter(([n]) => n === 'relay').map(([, url]) => url ?? '')).slice(0, 5),
      name: tagValue(message.tags, 'group-name')?.slice(0, 80),
      createdAt: message.created_at,
    };
  } catch {
    return undefined;
  }
}

/** Add an invite's keys to the keyring. Returns the same object when nothing changed. */
export function mergeInvite(keyring: GroupKeyring, invite: GroupInvite): GroupKeyring {
  const existing = keyring[invite.groupId];
  const epochs: Record<string, GroupEpoch> = { ...(existing?.epochs ?? {}) };
  if (!epochs[invite.epochPubkey]) epochs[invite.epochPubkey] = { secret: invite.epochSecret, since: invite.createdAt };

  // The newest epoch is current; each older one retires when the next one appears.
  const ordered = Object.entries(epochs).sort((a, b) => a[1].since - b[1].since);
  ordered.forEach(([key, epoch], index) => {
    const next = ordered[index + 1];
    epochs[key] = next ? { ...epoch, retiredAt: next[1].since } : { secret: epoch.secret, since: epoch.since };
  });

  const rejoined = existing?.leftAt !== undefined && invite.createdAt > existing.leftAt;
  const next: GroupKeys = {
    id: invite.groupId,
    identitySecret: existing?.identitySecret ?? invite.identitySecret,
    current: ordered[ordered.length - 1][0],
    epochs,
    relays: invite.relays.length > 0 ? invite.relays : (existing?.relays ?? []),
    name: invite.name ?? existing?.name,
    topics: existing?.topics,
    joinedAt: existing?.joinedAt ?? invite.createdAt,
    leftAt: rejoined ? undefined : existing?.leftAt,
  };
  if (existing && JSON.stringify(existing) === JSON.stringify(next)) return keyring;
  return { ...keyring, [invite.groupId]: next };
}

/* -------------------------------------------------------------------------- */
/*                                    State                                   */
/* -------------------------------------------------------------------------- */

export interface GroupState {
  name: string;
  about?: string;
  picture?: string;
  members: string[];
  admins: string[];
  /** Members who can't send messages, with the time they were muted (unix seconds). */
  muted?: Record<string, number>;
  /** Pinned message (rumor) ids, newest first. */
  pinned?: string[];
  /** A channel since this time (unix seconds): only admins post, members read and react. */
  channel?: number;
  /** Slow mode: seconds between one member's messages (see slowMode.ts). */
  slow?: number;
  /** Separate subjects, in the order shown. */
  topics?: GroupTopic[];
  /** Admins without the group key -> what they may do (see roles.ts). `admins` lists the full ones. */
  roles?: Record<string, string[]>;
  /** People who lost rights -> when, and whether they could delete. What they did before stays valid. */
  former?: Record<string, { at: number; delete?: boolean }>;
  /** Which actions of those admins are already part of this state: up to `from`, and these ids. */
  log?: { from: number; done: string[] };
  epoch: string;
  updatedAt: number;
}

const stateSchema = z.object({
  name: z.string().max(120),
  about: z.string().max(1000).optional(),
  picture: z.string().max(2000).optional(),
  members: z.array(z.string().regex(HEX64)).max(MAX_GROUP_MEMBERS),
  /** Members past the first 200: their public keys one after another, in base64. */
  more: z.string().max(20_000).optional(),
  admins: z.array(z.string().regex(HEX64)),
  muted: z.record(z.string().regex(HEX64), z.number()).optional(),
  pinned: z.array(z.string().regex(HEX64)).max(20).optional(),
  channel: z.number().int().nonnegative().optional(),
  slow: z.number().int().positive().optional().catch(undefined),
  // A list this version can't read must not hide the whole group.
  topics: topicsSchema.optional().catch(undefined),
  roles: z.record(z.string().regex(HEX64), z.array(z.string())).optional().catch(undefined),
  former: z.record(z.string().regex(HEX64), z.object({ at: z.number(), delete: z.boolean().optional() })).optional().catch(undefined),
  log: z.object({ from: z.number(), done: z.array(z.string()) }).optional().catch(undefined),
  epoch: z.string().regex(HEX64),
  updatedAt: z.number(),
});

const KEY_BYTES = 32;
const packMembers = (members: string[]) => base64.encode(fromHex(members.join('')));

function unpackMembers(more: string): string[] {
  const bytes = base64.decode(more);
  return Array.from({ length: Math.floor(bytes.length / KEY_BYTES) }, (_, index) => toHex(bytes.subarray(index * KEY_BYTES, (index + 1) * KEY_BYTES)));
}

/** Sign the group state with the identity key, encrypted for the state's epoch. */
export function signGroupState(identitySecret: string, state: GroupState): NostrEvent {
  const key = nip44.v2.utils.getConversationKey(fromHex(identitySecret), state.epoch);
  const members = state.members.slice(0, LISTED_MEMBERS);
  const more = state.members.slice(LISTED_MEMBERS, MAX_GROUP_MEMBERS);
  return finalizeEvent(
    {
      kind: GROUP_STATE_KIND,
      created_at: state.updatedAt,
      tags: [
        ['d', GROUP_STATE_D],
        ['alt', 'Encrypted nostr.buzz group info'],
      ],
      content: nip44.v2.encrypt(JSON.stringify({ ...state, members, ...(more.length > 0 && { more: packMembers(more) }) }), key),
    },
    fromHex(identitySecret),
  );
}

/** Decrypt a group state with any epoch key we hold. `removed` = encrypted for an epoch we don't have. */
export function decryptGroupState(event: NostrEvent, keys: GroupKeys): GroupState | 'removed' {
  const epochs = [keys.current, ...Object.keys(keys.epochs).filter((key) => key !== keys.current)];
  for (const epoch of epochs) {
    const secret = keys.epochs[epoch]?.secret;
    if (!secret) continue;
    try {
      const key = nip44.v2.utils.getConversationKey(fromHex(secret), event.pubkey);
      const { more, ...state } = stateSchema.parse(JSON.parse(nip44.v2.decrypt(event.content, key)));
      const members = more ? [...new Set([...state.members, ...unpackMembers(more)])].slice(0, MAX_GROUP_MEMBERS) : state.members;
      return { ...state, members, updatedAt: event.created_at };
    } catch {
      // Try the next epoch.
    }
  }
  return 'removed';
}

/** What the UI needs to know about a group. */
export interface GroupView {
  id: string;
  name: string;
  about?: string;
  picture?: string;
  members: string[];
  /** Full admins: they hold the group key. */
  admins: string[];
  /** Admins with only some rights. */
  roles: Record<string, string[]>;
  /** Everyone with any rights. */
  staff: string[];
  former: Record<string, { at: number; delete?: boolean }>;
  /** Muted members → since when (messages after that are hidden). */
  muted: Record<string, number>;
  /** Pinned message ids, newest first. */
  pinned: string[];
  /** The current user is a full admin. */
  isAdmin: boolean;
  /** What the current user may do. */
  can: Record<Right, boolean>;
  /** The current user can't send messages here. */
  isMuted: boolean;
  /** A channel since then (unix seconds): only admins post, everyone else reads and reacts. */
  channel?: number;
  /** Slow mode: seconds between one member's messages. */
  slow?: number;
  /** The same for the current user: 0 for admins, who don't wait. */
  slowForMe: number;
  /** Separate subjects, in the order shown. Empty: the group is one conversation. */
  topics: GroupTopic[];
  /** The current user can't post here: removed, muted, or a channel they don't run. */
  readOnly: boolean;
  /** The current state is encrypted for a newer key: we were removed. */
  removed: boolean;
  /** The state has been fetched at least once. */
  loaded: boolean;
}

/** In a channel, everything a non-admin sends after it became one is hidden, except reactions and taking them back. */
export function channelHides(channel: { since?: number; admins: readonly string[] }, pubkey: string, kind: number, createdAt: number): boolean {
  if (channel.since === undefined || createdAt < channel.since || channel.admins.includes(pubkey)) return false;
  return kind !== DM_KIND.reaction && kind !== DM_KIND.deletion;
}
