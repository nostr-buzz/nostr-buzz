/**
 * Settings that follow the account to every device: kept in one NIP-78 event (kind 30078),
 * encrypted to the user's own key (NIP-44), so relays see only that something was saved.
 *
 * Each part carries the time it last changed, and on a merge the newer part wins, so changing
 * the sound on the phone and pinning a chat on the laptop both survive.
 */
import type { ChatSettings } from '@/contexts/AppContext';
import { DEFAULT_CHAT_SETTINGS } from '@/hooks/useChatSettings';
import { isSavedFeed, MAX_SAVED_FEEDS } from '@/lib/social/dvmFeeds';
import { isOwnFeed, MAX_OWN_FEEDS } from '@/lib/social/feedFilter';
import { isNavPin, MAX_NAV_PINS } from '@/lib/social/navPins';

import { ACCENTS } from '@/lib/appearance';
import { MAX_AWAY_TEXT } from '@/lib/dm/away';
import { type ChatAlerts, readAlerts } from '@/lib/dm/chatAlerts';
import { isInviteCode } from '@/lib/dm/inviteAnswer';
import { type ChatFolder, MAX_FOLDER_NAME, MAX_FOLDERS } from '@/lib/dm/folders';
import { privateStore } from '@/lib/privateStore';
import { readReplies, type SavedReply } from '@/lib/savedReplies';
import { CHAT_WALLPAPERS, FIAT_CURRENCIES } from '@/lib/chatWallpaper';

export const SYNC_KIND = 30078;
export const SYNC_D = 'nostr.buzz/settings';

/** Chat settings that are about the person, not about this device (permissions, screen, data use). */
export const SYNCED_SETTINGS = [
  'messageSound', 'messageTone', 'buzzSound', 'buzzShake', 'notificationPreviews', 'readReceipts', 'shareTyping',
  'legacyDMs', 'buzzFromStrangers', 'silenceUnknownCallers', 'mentionsFromFollowsOnly', 'enterToSend', 'linkPreviews', 'smallPictures', 'movingEmoji', 'assistant',
  'defaultTimer', 'spamFilter', 'trustScores', 'trustThreshold', 'quickZap', 'quickZapSats', 'savedFeeds', 'ownFeeds', 'hiddenPosts',
  'coverStrangerMedia', 'coverReported', 'navOrder', 'navHidden', 'navPins', 'sideWidgets', 'postingStreak', 'weatherStation',
  'autoRenew', 'chatWallpaper', 'currency', 'accent', 'look', 'profileThemes', 'quietHours', 'quietFrom', 'quietTo',
  'awaySince', 'awayFor', 'awayUntil', 'awayText',
] as const satisfies readonly (keyof ChatSettings)[];

type SyncedSettings = Partial<Pick<ChatSettings, (typeof SYNCED_SETTINGS)[number]>>;

/** Muted, pinned, archived and starred chats. */
export interface SyncedChatPrefs {
  /** Every muted chat. One without an entry in `mutedUntil` is muted for good. */
  muted: string[];
  /** Muted chat id -> unix seconds the mute ends by itself. Apps from before timed mutes ignore it. */
  mutedUntil: Record<string, number>;
  pinned: string[];
  archived: string[];
  starred: Record<string, number>;
  /** Messages pinned in a direct chat (message id -> when). Only this person's devices see them. */
  pinnedMessages: Record<string, number>;
  /** Chats with a sound of their own, or that alert only for mentions. */
  alerts: Record<string, ChatAlerts>;
  /** The user's own chat folders, in order. */
  folders: ChatFolder[];
  /** The code in this person's invite links (see lib/dm/inviteAnswer.ts); empty before the first one. */
  invite: string;
}

export interface SyncValues extends SyncedChatPrefs {
  settings: SyncedSettings;
  /** Answers the user often writes. */
  replies: readonly SavedReply[];
}

export const SYNC_FIELDS = ['settings', 'muted', 'mutedUntil', 'pinned', 'archived', 'starred', 'pinnedMessages', 'folders', 'invite', 'replies', 'alerts'] as const;
export type SyncField = (typeof SYNC_FIELDS)[number];

export type SyncBlob = {
  v: 1;
  fields: { [F in SyncField]?: { at: number; value: SyncValues[F] } };
};

/** What this device last knew of each part: when it changed and what it was. */
export interface SyncMeta {
  fields: { [F in SyncField]?: { at: number; hash: string } };
  /** The newest synced event this device has applied or published. */
  eventId?: string;
}

const TONES = ['pop', 'chime', 'ding', 'drop'];
const LIMITS: Partial<Record<keyof ChatSettings, [number, number]>> = {
  defaultTimer: [0, 365 * 24 * 60 * 60],
  quickZapSats: [1, 1_000_000],
  trustThreshold: [0, 100],
  quietFrom: [0, 1439],
  quietTo: [0, 1439],
  awaySince: [0, 1e10],
  awayUntil: [0, 1e10],
};

export function pickSettings(settings: ChatSettings): SyncedSettings {
  const picked: Record<string, unknown> = {};
  for (const key of SYNCED_SETTINGS) picked[key] = settings[key];
  return picked as SyncedSettings;
}

/** Only known settings, of the right type and range; anything else from the event is dropped. */
function cleanSettings(value: unknown): SyncedSettings | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const source = value as Record<string, unknown>;
  const clean: Record<string, unknown> = {};
  for (const key of SYNCED_SETTINGS) {
    const item = source[key];
    if (key === 'savedFeeds') {
      if (Array.isArray(item) && item.length <= MAX_SAVED_FEEDS && item.every(isSavedFeed)) clean[key] = item;
      continue;
    }
    if (key === 'ownFeeds') {
      if (Array.isArray(item) && item.length <= MAX_OWN_FEEDS && item.every(isOwnFeed)) clean[key] = item;
      continue;
    }
    if (key === 'navPins') {
      if (Array.isArray(item) && item.length <= MAX_NAV_PINS && item.every(isNavPin)) clean[key] = item;
      continue;
    }
    if (typeof item !== typeof DEFAULT_CHAT_SETTINGS[key]) continue;
    if (key === 'messageTone' && !TONES.includes(item as string)) continue;
    if (key === 'chatWallpaper' && !(CHAT_WALLPAPERS as readonly string[]).includes(item as string)) continue;
    if (key === 'look' && (item as string).length > 4000) continue;
    if (key === 'weatherStation' && !/^(?:[0-9a-f]{64})?$/.test(item as string)) continue;
    if (key === 'awayFor' && !/^(?:[0-9a-f]{64})?$/.test(item as string)) continue;
    if (key === 'awayText' && (item as string).length > MAX_AWAY_TEXT) continue;
    if (key === 'sideWidgets' && (item as string).length > 200) continue;
    if (key === 'hiddenPosts' && (item as string).length > 300) continue;
    if ((key === 'navOrder' || key === 'navHidden') && (item as string).length > 1000) continue;
    if (key === 'accent' && !(ACCENTS as readonly string[]).includes(item as string)) continue;
    if (key === 'currency' && !(FIAT_CURRENCIES as readonly string[]).includes(item as string)) continue;
    const range = LIMITS[key];
    if (typeof item === 'number' && (!Number.isInteger(item) || (range && (item < range[0] || item > range[1])))) continue;
    clean[key] = item;
  }
  return clean as SyncedSettings;
}

/** A chat id: the other people's pubkeys joined by commas (or a group's pubkey). */
const CHAT_ID = /^[0-9a-f]{64}(?:,[0-9a-f]{64}){0,99}$/;
const ids = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.length <= 5000 && value.every((id) => typeof id === 'string' && CHAT_ID.test(id)) ? [...new Set(value as string[])] : undefined;

function stars(value: unknown): Record<string, number> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 5000) return undefined;
  const clean: Record<string, number> = {};
  for (const [id, at] of entries) if (/^[0-9a-f]{64}$/.test(id) && typeof at === 'number' && Number.isFinite(at)) clean[id] = at;
  return clean;
}

function untils(value: unknown): Record<string, number> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 5000) return undefined;
  const clean: Record<string, number> = {};
  for (const [id, until] of entries) if (CHAT_ID.test(id) && typeof until === 'number' && Number.isFinite(until) && until > 0) clean[id] = until;
  return clean;
}

function folderList(value: unknown): ChatFolder[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_FOLDERS) return undefined;
  const clean: ChatFolder[] = [];
  for (const item of value as Partial<Record<keyof ChatFolder, unknown>>[]) {
    const chats = ids(item?.chats);
    if (typeof item?.id !== 'string' || !item.id || item.id.length > 64 || typeof item.name !== 'string' || !item.name || item.name.length > MAX_FOLDER_NAME || !chats) return undefined;
    clean.push({ id: item.id, name: item.name, chats });
  }
  return clean;
}

/** The decrypted event content, checked part by part. */
export function parseBlob(text: string): SyncBlob | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object' || (raw as { v?: unknown }).v !== 1) return undefined;
  const source = (raw as { fields?: Record<string, { at?: unknown; value?: unknown } | undefined> }).fields ?? {};
  const blob: SyncBlob = { v: 1, fields: {} };
  const take = <F extends SyncField>(field: F, value: SyncValues[F] | undefined) => {
    const at = source[field]?.at;
    if (value !== undefined && typeof at === 'number' && Number.isFinite(at) && at > 0) blob.fields[field] = { at, value } as SyncBlob['fields'][F];
  };
  take('settings', cleanSettings(source.settings?.value));
  take('muted', ids(source.muted?.value));
  take('mutedUntil', untils(source.mutedUntil?.value));
  take('pinned', ids(source.pinned?.value));
  take('archived', ids(source.archived?.value));
  take('starred', stars(source.starred?.value));
  take('pinnedMessages', stars(source.pinnedMessages?.value));
  take('alerts', readAlerts(source.alerts?.value, (id) => CHAT_ID.test(id)));
  take('folders', folderList(source.folders?.value));
  take('replies', readReplies(source.replies?.value));
  take('invite', source.invite?.value === '' || isInviteCode(source.invite?.value) ? source.invite.value : undefined);
  return blob;
}

/** A stable text for comparing a part with what was last synced. It holds the part itself, so it is stored as privately. */
export function hashOf(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : item);
}

/** Parts of the remote blob newer than what this device knows. */
export function newerRemote(meta: SyncMeta, blob: SyncBlob): SyncField[] {
  return SYNC_FIELDS.filter((field) => {
    const remote = blob.fields[field];
    return !!remote && remote.at > (meta.fields[field]?.at ?? 0);
  });
}

/** Parts changed here since they were last synced (their value no longer matches). */
export function changedHere(meta: SyncMeta, values: SyncValues): SyncField[] {
  return SYNC_FIELDS.filter((field) => meta.fields[field]?.hash !== hashOf(values[field]));
}

export function blobOf(meta: SyncMeta, values: SyncValues): SyncBlob {
  const fields: Partial<Record<SyncField, { at: number; value: unknown }>> = {};
  for (const field of SYNC_FIELDS) {
    const at = meta.fields[field]?.at ?? 0;
    if (at > 0) fields[field] = { at, value: values[field] };
  }
  return { v: 1, fields: fields as SyncBlob['fields'] };
}

const metaKey = (pubkey: string) => `nostr-buzz:sync:${pubkey}`;

export function loadMeta(pubkey: string): SyncMeta | undefined {
  try {
    const raw = privateStore.getItem(metaKey(pubkey));
    const value = raw ? JSON.parse(raw) as SyncMeta : undefined;
    return value && typeof value.fields === 'object' && value.fields ? value : undefined;
  } catch {
    return undefined;
  }
}

export function saveMeta(pubkey: string, meta: SyncMeta): void {
  try {
    privateStore.setItem(metaKey(pubkey), JSON.stringify(meta));
  } catch {
    // Storage full, or locked from another tab: syncing goes on from memory.
  }
}
