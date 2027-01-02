import { withClientTag } from '@/lib/clientTag';
import { type NostrEvent, type NostrFilter, type NostrMetadata, type NostrSigner, NSecSigner } from '@nostrify/nostrify';
import { BlossomUploader } from '@nostrify/nostrify/uploaders';
import { useNostr } from '@nostrify/react';
import type { NUser } from '@nostrify/react/login';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { z } from 'zod';
import { verifyEvent } from 'nostr-tools';

import { DMContext, type DMContextValue, type DMStatus, type SendOptions } from '@/contexts/DMContext';
import { useAppContext } from '@/hooks/useAppContext';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useBuzz } from '@/hooks/useBuzz';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useCustomEmoji } from '@/hooks/useCustomEmoji';
import { dmRelayInfoQueryOptions, useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useFollows } from '@/hooks/useFollows';
import { useChatLock } from '@/hooks/useChatLock';
import { useDmReadSync } from '@/hooks/useDmReadSync';
import { useLocalSecret } from '@/hooks/useLocalSecret';
import { usePushSync } from '@/hooks/usePushSync';
import { getEffectiveBlossomServers } from '@/lib/appBlossom';
import { atTableWith } from '@/lib/games/table';
import { replyKey, replyToken } from '@/lib/calls/callReply';
import { ROOM_CALL_KIND, ROOM_RING_SECONDS, type RoomInvite, type RoomPhase } from '@/lib/calls/roomKeys';
import { pushGet, saveCallResult, updateCallWake, type WorkerMessage } from '@/lib/push/store';
import {
  roomCallHistory, roomCallPeer, roomCallTags, freshRoomCall, parseRoomCall,
  CALL_SIGNAL_KIND,
  callSignalTags,
  type CallSignalType,
  emitCallEvent,
  type GroupCall,
  EPHEMERAL_WRAP_KIND,
  parseCallOffer,
  parseCallSignal,
  RING_SECONDS,
} from '@/lib/calls/protocol';
import { callRingKey, ringTag } from '@/lib/calls/ringTag';
import { dropMovedFiles } from '@/lib/move/files';
import { importedFrom, isCleared, isImported, meetImported } from '@/lib/move/imported';
import { clearCachedMessages, deleteCachedMessages, deleteExpiredMessages, loadCachedMessages, deleteCachedMessage, OUTBOX_PREFIX, restoreCached, saveCachedMessages } from '@/lib/dm/cache';
import { voteLock } from '@/lib/dm/chatPoll';
import { resendsByItself } from '@/lib/dm/outbox';
import { listNoteId, listNoteTags, listPlainText, type ListChange, parseSharedList, withList } from '@/lib/dm/sharedList';
import { BOMB_COOLDOWN_MS, currentBadge } from '@/lib/bomb';
import { PROOF_TAG } from '@/lib/supporterBadge';
import { dropPendingUpload, keepPendingUpload, loadPendingUploads } from '@/lib/dm/pendingUploads';
import { type CustomEmoji, emojiTagsForText, readCustomEmoji } from '@/lib/customEmoji';
import { AWAY_TAG } from '@/lib/dm/away';
import { type ChatAlerts, readAlerts, withAlerts } from '@/lib/dm/chatAlerts';
import { isSilentMessage, SILENT_TAG } from '@/lib/dm/silent';
import { LIVE_SECONDS, liveNote, liveNoteId, type LivePlace, type LiveShare, liveShares, liveTag, noteLive } from '@/lib/dm/liveLocation';
import type { LatLon } from '@/lib/geohash';
import { locationLink } from '@/lib/location';
import { collectOpened, holdsFile, isViewOnce, openedMessageId, type OpenedNotes, openedNoteTags, VIEW_ONCE_SECONDS, VIEW_ONCE_TAG, withOpened, withoutFile } from '@/lib/dm/viewOnce';
import { decodeBasicEmoji, encodeBasicEmoji, legacyEmojiResolver, messageEmojiTags, readReaction } from '@/lib/dm/emoji';
import { findGroupKey, GROUP_KEYS_D_TAGS, GROUP_KEYS_KIND, signGroupKeys } from '@/lib/groups/groupKeys';
import { queryRelays } from '@/lib/social/queryRelays';
import { RECOVERY_CONTENT, type RecoveryNote, recoveryNoteTags } from '@/lib/dm/recoveryNote';
import { answersInvite, INVITE_ANSWER, inviteAnswerTags, newInviteCode } from '@/lib/dm/inviteAnswer';
import { type ChatFolder, withFolder } from '@/lib/dm/folders';
import { isQuiet, quietHoursOf } from '@/lib/quietHours';
import { expirationOf, isExpired, isTimerMessage, timerMessage, timerSeconds } from '@/lib/dm/disappearing';
import {
  BUZZ_CONTENT,
  BUZZ_TAG,
  type ChatEffect,
  chatEffect,
  conversationIdFromParticipants,
  conversationRoute,
  effectContent,
  effectMark,
  effectPicture,
  effectShout,
  effectTags,
  getParticipants,
  getReplyTarget,
  getSubject,
  isBuzz,
  RAIN_TAG,
  MAX_GROUP_PARTICIPANTS,
  messagePreview,
  participantsFromConversationId,
} from '@/lib/dm/conversation';
import { applyAction, applyActions, GROUP_ACTION_D, GROUP_ACTION_KIND, type GroupAction, groupLog, isStaff, mayDelete, type Right, RIGHTS, type Rights, withRights } from '@/lib/groups/roles';
import { lastPostAt, SlowModeError, slowWait } from '@/lib/groups/slowMode';
import { GENERAL, type GroupTopic, MAX_TOPICS, sortIntoTopics, splitRoom, TOPIC_TAG, topicFor, topicRoom, topicSearch, topicTagOf } from '@/lib/groups/topics';
import { advanceRead, covers, readEnvelope, type ReadCursors } from '@/lib/dm/readCursor';
import { dmReactionReadId } from '@/lib/dm/reactionReadId';
import { encryptFile } from '@/lib/dm/fileCrypto';
import { prepareUpload } from '@/lib/media/compress';
import { loadDraft, saveDraft, setSocialReplyDraft } from '@/lib/drafts';
import {
  createLimiter,
  createRumor,
  isStoryGiftWrap,
  isSubscriberPostWrap,
  NIP44_UNSUPPORTED,
  nowSeconds,
  sealRumor,
  unwrapGiftWrap,
  wrapSeal,
} from '@/lib/dm/nip17';
import { createUnwrapper } from '@/lib/dm/unwrapper';
import { DEFAULT_INBOX_RELAYS, uniqueRelays } from '@/lib/dm/relays';
import { ChatSecurityPreferences, isDirectPeer, legacyFilters, legacyPeer, outgoingProtocol } from '@/lib/dm/securityMode';
import { type ChatMessage, type ChatSecurityMode, type Conversation, DM_KIND, type DMProtocol, type ReactionGroup, type Rumor, VISIBLE_KINDS } from '@/lib/dm/types';
import { displayName } from '@/lib/format';
import { mentionsPubkey, readableMentions } from '@/lib/mentions';
import {
  channelHides,
  decryptGroupState,
  fromHex,
  GROUP_STATE_D,
  GROUP_STATE_KIND,
  type GroupKeyring,
  type GroupKeys,
  type GroupState,
  type GroupView,
  buildInviteLink,
  GROUP_JOIN_CONTENT,
  GROUP_JOIN_TAG,
  type GroupInvite,
  inviteTags,
  isActiveGroup,
  isGroupInvite,
  MAX_GROUP_MEMBERS,
  isGroupJoin,
  loadKeyring,
  mergeInvite,
  newKeypair,
  parseInvite,
  saveKeyring,
  signGroupState,
} from '@/lib/groups/groups';
import { acknowledgeForegroundMessage, closeNotifications, fitsInlinePush, getDelivery, ignoreOwnWraps, notifyPush, PUSH_REPLY_EVENT, quietWraps, showLocalNotification, takePendingReplies } from '@/lib/push/client';
import type { SyncedChatPrefs } from '@/lib/settingsSync';
import { playMessageSound } from '@/lib/sounds';

import { t, tf } from '@/lib/i18n';
const TWO_DAYS = 2 * 24 * 60 * 60;
/** How often the outbox looks for messages to send again, and how long a failing one waits. */
const RETRY_TICK_MS = 15_000;
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 10 * 60_000;
const STATUS_KIND = 30315;
const TYPING_SECONDS = 7;
/** How many "Delete for me" marks one device keeps. */
const MAX_HIDDEN = 5000;
const BUZZ_COOLDOWN_MS = 8000;
/** Receipts are only sent for messages this recent, so an old inbox doesn't send a flood. */
const RECEIPT_WINDOW = 3 * 24 * 60 * 60;
/** How many of one's own pins are kept, across all direct chats. */
const MAX_PINNED_MESSAGES = 500;
/** Marks a message as passed on from another chat. */
const FORWARDED_TAG = ['forwarded', '1'];
/** File tags a forwarded file keeps (not reply, subject or room tags). */
const FORWARDED_FILE_TAGS: ReadonlySet<string> = new Set([
  'file-type',
  'encryption-algorithm',
  'decryption-key',
  'decryption-nonce',
  'x',
  'ox',
  'size',
  'dim',
  'filename',
  'blurhash',
  'thumb',
  'alt',
  'waveform',
  'duration',
  'video-note',
]);
/**
 * A file's own tags from how it was sent: a voice message's shape and length (the `waveform` and
 * `duration` fields of NIP-A0), a round video message's length, a photo's album.
 */
function fileTags(opts?: SendOptions): string[][] {
  return [
    ...(opts?.voice ? [['duration', String(opts.voice.duration)], ['waveform', opts.voice.waveform]] : []),
    ...(opts?.videoNote ? [['duration', String(opts.videoNote.duration)], ['video-note', '1']] : []),
    ...(opts?.album && !opts.viewOnce ? [['album', opts.album]] : []),
    ...(opts?.viewOnce ? [VIEW_ONCE_TAG] : []),
    ...(opts?.silent ? [SILENT_TAG] : []),
  ];
}
const NIP17_KINDS: ReadonlySet<number> = new Set([DM_KIND.chat, DM_KIND.file, DM_KIND.reaction, DM_KIND.deletion, DM_KIND.call, DM_KIND.read]);

/* -------------------------------------------------------------------------- */
/*                               Message store                                */
/* -------------------------------------------------------------------------- */

/** Hands a message to the push server. A quiet one is handed over before any relay has it, or the server would ring for it. */
async function pushMessage(wrap: NostrEvent, relays: string[], rumor: Rumor): Promise<void> {
  const silent = isSilentMessage(rumor);
  const told = notifyPush(wrap, relays, { silent });
  if (silent) await told;
}

// A disconnected remote signer can leave its request pending indefinitely.
// Only a seal returned within the attempt may proceed to publication.
async function sealForDelivery(...args: Parameters<typeof sealRumor>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      sealRumor(...args),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(t('The signer did not respond.'))), 60_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** An upload that has not finished by now is treated as failed, so it can be retried. */
const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;
/** Largest file sent in a chat, after a video's compression. */
/** Group invites sent side by side. */
const INVITES_AT_ONCE = 6;
/** Up to this many members, a changed group key is also sent to each of them. */
const INVITE_EACH = 50;
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/** Holds every decrypted message; batches notifications so bursts render once. */
class MessageStore {
  private messages = new Map<string, ChatMessage>();
  private snapshot: ChatMessage[] = [];
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly owner: string | undefined) {}

  private key(message: ChatMessage): string {
    // IndexedDB stores one record per delivery. Keep rewraps distinct in memory
    // too, so hydration order cannot lose a receipt or mix group epochs.
    if (message.kind === DM_KIND.reaction && message.pubkey !== this.owner && message.envelopeId) {
      return `reaction-wrap:${message.envelopeId}`;
    }
    return message.id;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  get(id: string): ChatMessage | undefined {
    return this.messages.get(id);
  }

  upsert(messages: ChatMessage[], immediate = false) {
    if (messages.length === 0) return;
    meetImported(messages, this.owner);
    for (const message of messages) {
      const key = this.key(message);
      const previous = this.messages.get(key);
      this.messages.set(key, previous ? { ...previous, ...message } : message);
    }
    this.emit(immediate);
  }

  patch(id: string, patch: Partial<ChatMessage>) {
    const previous = this.messages.get(id);
    if (!previous) return;
    this.messages.set(id, { ...previous, ...patch });
    this.emit(true);
  }

  removeAll(messages: readonly ChatMessage[]) {
    for (const message of messages) this.messages.delete(this.key(message));
    this.emit(true);
  }

  remove(message: ChatMessage | string) {
    if (this.messages.delete(typeof message === 'string' ? message : this.key(message))) this.emit(true);
  }

  private emit(immediate: boolean) {
    if (immediate) {
      if (this.timer) clearTimeout(this.timer);
      this.flush();
      return;
    }
    this.timer ??= setTimeout(this.flush, 80);
  }

  private flush = () => {
    this.timer = undefined;
    this.snapshot = [...this.messages.values()];
    for (const listener of this.listeners) listener();
  };
}

/* -------------------------------------------------------------------------- */
/*                             Per-user preferences                           */
/* -------------------------------------------------------------------------- */

interface DMPrefs extends ReadCursors {
  /** Every muted chat. One without an entry in `mutedUntil` is muted for good (the form from before timed mutes). */
  muted: string[];
  /** Muted chat id -> unix seconds the mute ends by itself. */
  mutedUntil?: Record<string, number>;
  /** Chats that alert in their own way. */
  alerts?: Record<string, ChatAlerts>;
  pinned: string[];
  /** When this account was first opened on this device; older messages count as read. */
  firstSeen: number;
  /** Reads performed on this device, used only for optional receipts to peers. */
  localRead?: Record<string, number>;
  /** conversationId -> newest message time a read receipt was sent for. */
  receipts?: Record<string, number>;
  /** conversationId -> unix seconds the chat was deleted on this device (older messages stay hidden). */
  cleared?: Record<string, number>;
  /** Chats moved out of the main list (they stay there when new messages arrive). */
  archived?: string[];
  /** Starred message id -> unix seconds it was starred. */
  starred?: Record<string, number>;
  /** Message pinned in a direct chat -> unix seconds it was pinned. */
  pinnedMessages?: Record<string, number>;
  /** Message id -> unix seconds it was deleted on this device only ("Delete for me"). */
  hidden?: Record<string, number>;
  /** Chats marked as unread by hand on this device, until they are next opened. */
  markedUnread?: string[];
  /** The user's own chat folders, in order. */
  folders?: ChatFolder[];
  /** The code in the user's invite links. */
  invite?: string;
}

const prefsSchema = z.object({
  read: z.record(z.string(), z.number()),
  localRead: z.record(z.string(), z.number()).optional(),
  readIds: z.record(z.string(), z.array(z.string())).optional(),
  muted: z.array(z.string()),
  mutedUntil: z.record(z.string(), z.number()).optional(),
  alerts: z.unknown().transform((value) => readAlerts(value, () => true)).optional(),
  pinned: z.array(z.string()),
  firstSeen: z.number(),
  receipts: z.record(z.string(), z.number()).optional(),
  cleared: z.record(z.string(), z.number()).optional(),
  archived: z.array(z.string()).optional(),
  starred: z.record(z.string(), z.number()).optional(),
  pinnedMessages: z.record(z.string(), z.number()).optional(),
  hidden: z.record(z.string(), z.number()).optional(),
  markedUnread: z.array(z.string()).optional(),
  folders: z.array(z.object({ id: z.string(), name: z.string(), chats: z.array(z.string()) })).optional(),
  invite: z.string().optional(),
});

const prefsKey = (pubkey: string) => `nostr-buzz:dm-prefs:${pubkey}`;

function loadPrefs(pubkey: string | undefined): DMPrefs {
  const fallback: DMPrefs = { read: {}, muted: [], pinned: [], firstSeen: nowSeconds() };
  if (!pubkey) return fallback;
  try {
    const raw = localStorage.getItem(prefsKey(pubkey));
    if (raw) return prefsSchema.parse(JSON.parse(raw));
  } catch {
    // Corrupt or unavailable storage: start fresh.
  }
  return fallback;
}

/** Muted at `now`: on the list, and its timed mute (if it has one) has not run out. */
function isMutedAt(prefs: DMPrefs, id: string, now: number): boolean {
  if (!prefs.muted.includes(id)) return false;
  const until = prefs.mutedUntil?.[id];
  return until === undefined || until > now;
}

/** Without the timed mutes that ran out, and without times left behind by chats no longer muted. */
function endTimedMutes(prefs: DMPrefs, now: number): DMPrefs {
  const untils = prefs.mutedUntil;
  if (!untils) return prefs;
  const ended = new Set(Object.keys(untils).filter((id) => untils[id] <= now));
  const kept = Object.entries(untils).filter(([id]) => !ended.has(id) && prefs.muted.includes(id));
  if (kept.length === Object.keys(untils).length) return prefs;
  return { ...prefs, muted: prefs.muted.filter((id) => !ended.has(id)), mutedUntil: Object.fromEntries(kept) };
}

function savePrefs(pubkey: string, prefs: DMPrefs) {
  try {
    localStorage.setItem(prefsKey(pubkey), JSON.stringify(prefs));
  } catch {
    // Storage full or blocked; prefs are a convenience.
  }
}

/* -------------------------------------------------------------------------- */
/*                         Building conversations                             */
/* -------------------------------------------------------------------------- */

function byTime(a: ChatMessage, b: ChatMessage) {
  return a.created_at - b.created_at || a.id.localeCompare(b.id);
}

function emptyConversation(id: string, me: string): Conversation {
  const participants = participantsFromConversationId(id);
  return {
    id,
    participants,
    isSelf: id === me,
    isGroup: participants.length > 1,
    messages: [],
    reactions: new Map(),
    editedIds: new Set(),
    lastActivity: 0,
    unreadCount: 0, unread: [],
    unreadMentions: 0,
    isRequest: false,
    usesLegacy: false,
    peerReadUntil: 0,
    disappearAfter: 0,
  };
}

/** A nostr.buzz group the user is in: its keys plus what the UI shows. */
interface GroupContext {
  keys: GroupKeys;
  view: GroupView;
}

function buildConversation(
  id: string,
  list: ChatMessage[],
  me: string,
  follows: ReadonlySet<string>,
  prefs: DMPrefs,
  group?: GroupContext,
): Conversation {
  list.sort(byTime);
  const iParticipated = list.some((message) => message.pubkey === me);
  // "Delete chat" hides everything up to that moment on this device; newer messages show again.
  const clearedAt = prefs.cleared?.[id] ?? 0;
  // "Delete for me": gone on this device, untouched for everyone else.
  const hidden = prefs.hidden;
  // The newest timer message (from anyone in the chat) sets the disappearing messages timer.
  let disappearAfter = 0;
  for (const message of list) if (isTimerMessage(message)) disappearAfter = timerSeconds(message);

  // Deletions only apply to events by the same author (kind 5 semantics).
  const deletions = new Map<string, Map<string, number>>();
  for (const message of list) {
    if (message.kind !== DM_KIND.deletion) continue;
    for (const [name, value] of message.tags) {
      if (name !== 'e' || !value) continue;
      let authors = deletions.get(value);
      if (!authors) deletions.set(value, (authors = new Map()));
      // Its first one counts: a right lost later doesn't bring the message back.
      if (!authors.has(message.pubkey)) authors.set(message.pubkey, message.created_at);
    }
  }
  // In nostr.buzz groups, admins with that right can also delete other people's messages.
  const isDeleted = (message: ChatMessage) => {
    const deleters = deletions.get(message.id);
    if (!deleters) return false;
    if (deleters.has(message.pubkey)) return true;
    if (group) for (const [pubkey, at] of deleters) if (mayDelete(group.view, pubkey, at)) return true;
    return false;
  };

  // What people changed in the chat's shared lists, oldest first.
  const listNotes = new Map<string, ChatMessage[]>();
  for (const message of list) {
    const of = listNoteId(message);
    if (!of) continue;
    const notes = listNotes.get(of);
    if (notes) notes.push(message);
    else listNotes.set(of, [message]);
  }

  const messages: ChatMessage[] = [];
  const deletedSlots = new Set<string>();
  for (const message of list) {
    if (!VISIBLE_KINDS.has(message.kind) || isCleared(message, clearedAt) || hidden?.[message.id]) continue;
    if (isDeleted(message)) deletedSlots.add(`${message.pubkey}:${message.created_at}`);
    else messages.push(withList(message, listNotes.get(message.id)));
  }

  // An edit = delete + republish with the same timestamp.
  const editedIds = new Set<string>();
  for (const message of messages) {
    if (deletedSlots.has(`${message.pubkey}:${message.created_at}`)) editedIds.add(message.id);
  }

  const reactions = new Map<string, ReactionGroup[]>();
  const visibleTargets = new Set(messages.map(message => message.id));
  for (const message of list) {
    if (message.kind !== DM_KIND.reaction || message.created_at <= clearedAt || isDeleted(message)) continue;
    const target = [...message.tags].reverse().find(([name, value]) => name === 'e' && value)?.[1];
    if (!target || !visibleTargets.has(target)) continue;
    const reaction = readReaction(message.content, message.tags);
    if (!reaction) continue;
    const groups = reactions.get(target) ?? [];
    let badge = groups.find((g) => g.key === reaction.key);
    if (!badge) {
      badge = { ...reaction, pubkeys: [], times: {}, readIds: [] };
      groups.push(badge);
    }
    if (!badge.pubkeys.includes(message.pubkey)) badge.pubkeys.push(message.pubkey);
    badge.times[message.pubkey] = Math.min(badge.times[message.pubkey] ?? Infinity, message.created_at);
    if (message.pubkey === me) {
      badge.mine = message;
    } else if (message.protocol === 'nip17') {
      badge.readIds.push(dmReactionReadId(me, message.id));
      // Personal gift wraps can identify generic pushes before decryption. An epoch
      // wrap is shared by the room, so only the account-scoped receipt leaves it.
      const wrap = message.envelopeId;
      if (!group && !message.via && wrap && wrap !== message.id && /^[a-f0-9]{64}$/.test(wrap)) badge.readIds.push(wrap);
    }
    reactions.set(target, groups);
  }
  for (const groups of reactions.values()) {
    for (const reaction of groups) reaction.readIds = [...new Set(reaction.readIds)].sort();
  }

  let subject: string | undefined;
  for (let i = list.length - 1; i >= 0 && !subject; i--) subject = getSubject(list[i]);

  if (group) subject = group.view.name;
  const isSelf = id === me;
  // A chat of its own from another app: nobody in it has the code it goes by.
  const brought = !group && !isSelf && messages.length > 0 && getSubject(messages[0]) ? importedFrom(messages[0]) : undefined;
  const writers = brought ? [...new Set(messages.map((message) => message.pubkey))].filter((p) => p !== me) : [];
  // With only the user's own messages in it, the code stands in: every chat shows someone's picture.
  const participants = group ? group.view.members.filter((p) => p !== me)
    : writers.length > 0 ? writers : participantsFromConversationId(id);
  const lastMessage = messages.at(-1);
  const readAt = prefs.read[id] ?? 0;
  const topics = group?.view.topics ?? [];
  const topicOf = topics.length > 0 ? sortIntoTopics(messages, topics, getReplyTarget) : undefined;
  const topicUnread = topicOf && new Map<string, { count: number; mentions: number }>();
  const unread: ChatMessage[] = [];
  let unreadMentions = 0;
  let lastIncomingProtocol: DMProtocol | undefined;
  for (const message of messages) {
    if (message.pubkey === me || isImported(message)) continue;
    lastIncomingProtocol = message.protocol;
    if (message.created_at < prefs.firstSeen || covers(readAt, prefs.readIds?.[id], message.created_at, message.envelopeId ?? message.id)) continue;
    // Read in its topic. The one it was sent to still counts after that topic is gone.
    const topic = topicOf?.get(message.id);
    if (group && [topic, topicTagOf(message)].some((of) => of !== undefined && readIn(prefs, topicRoom(id, of), message))) continue;
    unread.push(message);
    const mentioned = mentionsPubkey(message.content, me);
    if (mentioned) unreadMentions++;
    if (topicUnread && topic !== undefined) {
      const { count, mentions } = topicUnread.get(topic) ?? { count: 0, mentions: 0 };
      topicUnread.set(topic, { count: count + 1, mentions: mentions + (mentioned ? 1 : 0) });
    }
  }

  // Read receipts from the other person in a one-to-one chat.
  let peerReadUntil = 0;
  if (!group && participants.length === 1 && !isSelf) {
    for (const message of list) {
      if (message.kind !== DM_KIND.read || message.pubkey === me) continue;
      const until = Number(message.tags.find(([name]) => name === 'until')?.[1]);
      // A receipt can't cover messages sent after it was written.
      if (Number.isFinite(until)) peerReadUntil = Math.max(peerReadUntil, Math.min(until, message.created_at + 60));
    }
  }

  return {
    id,
    participants,
    isSelf,
    isGroup: group || brought ? true : participants.length > 1,
    importedFrom: brought,
    messages,
    reactions,
    editedIds,
    lastMessage,
    lastActivity: lastMessage?.created_at ?? group?.keys.joinedAt ?? 0,
    unreadCount: unread.length,
    unread,
    unreadMentions,
    subject,
    isRequest: group || brought ? false : !isSelf && !iParticipated && !participants.some((p) => follows.has(p))
      // Someone who came with this person's own invite link is no stranger.
      && !(participants.length === 1 && list.some((message) => answersInvite(message, prefs.invite))),
    usesLegacy: list.some((message) => message.protocol === 'nip04'),
    lastIncomingProtocol,
    peerReadUntil,
    disappearAfter,
    group: group?.view,
    groupLog: group && groupLog(list, group.view),
    lastPostAt: group && lastPostAt(list, me),
    topicOf,
    topicUnread,
  };
}

/** Whether a message is behind the read position of its chat, or of a topic in it. */
function readIn(cursors: ReadCursors, room: string, message: ChatMessage): boolean {
  return covers(cursors.read[room] ?? 0, cursors.readIds?.[room], message.created_at, message.envelopeId ?? message.id);
}

/** Group id -> the read positions of its topics as one text, to notice when one moves. */
function topicCursors({ read, readIds }: ReadCursors): Map<string, string> {
  const result = new Map<string, string>();
  for (const [room, until] of Object.entries(read)) {
    const { chat, topic } = splitRoom(room);
    if (topic !== undefined) result.set(chat, `${result.get(chat) ?? ''}${topic}:${until}:${readIds?.[room]?.join() ?? '*'};`);
  }
  return result;
}

/** What one chat was built from. While none of it changes, the chat keeps the object it had. */
interface BuiltInputs {
  list: ChatMessage[];
  me: string;
  follows: ReadonlySet<string>;
  group: GroupContext | undefined;
  cleared: number | undefined;
  hidden: DMPrefs['hidden'];
  read: number | undefined;
  firstSeen: number;
  readIds: NonNullable<DMPrefs['readIds']>[string] | undefined;
  invite: string | undefined;
  topicsRead: string | undefined;
}

function sameInputs(a: BuiltInputs, b: BuiltInputs): boolean {
  return a.me === b.me && a.follows === b.follows && a.group === b.group && a.cleared === b.cleared && a.hidden === b.hidden
    && a.topicsRead === b.topicsRead && a.invite === b.invite && a.read === b.read && a.firstSeen === b.firstSeen && a.readIds === b.readIds
    && a.list.length === b.list.length && a.list.every((message, index) => message === b.list[index]);
}

/**
 * The chats as last built. A new message changes one chat: the others are handed back as they
 * were, so their rows and bubbles have nothing to redraw.
 */
const built = new Map<string, { inputs: BuiltInputs; conversation: Conversation }>();

function buildConversations(
  all: ChatMessage[],
  me: string,
  follows: ReadonlySet<string>,
  prefs: DMPrefs,
  legacy: boolean,
  basicHistory: ReadonlySet<string>,
  groupContexts: ReadonlyMap<string, GroupContext>,
  blocked: ReadonlySet<string>,
  now: number,
  resolveEmoji: (message: ChatMessage) => ChatMessage,
  opened: OpenedNotes,
): Conversation[] {
  const buckets = new Map<string, ChatMessage[]>();
  for (const message of all) {
    if (!legacy && message.protocol === 'nip04' && !basicHistory.has(message.conversationId)) continue;
    // Disappearing messages that have expired (NIP-40).
    if (isExpired(message, now)) continue;
    // About a message that may be in another chat: it shows on that message (withOpened), and is no sign of a chat here.
    if (openedMessageId(message) || liveNoteId(message)) continue;
    // Blocked people: nothing they send shows anywhere, and the one-to-one chat with them is hidden.
    // Their messages stay stored, so unblocking brings everything back.
    if (message.pubkey !== me && blocked.has(message.pubkey)) continue;
    if (blocked.has(message.conversationId)) continue;
    // Group key backups the user sends to themselves stay out of "Saved messages".
    if (message.conversationId === me && isGroupInvite(message)) continue;
    if (message.via) {
      const group = groupContexts.get(message.conversationId);
      // A group we left, or a message sent with a key retired by a member removal.
      if (!group) continue;
      const retiredAt = group.keys.epochs[message.via]?.retiredAt;
      if (retiredAt !== undefined && message.created_at > retiredAt + 60) continue;
      // Muted members can't post: hide anything they sent after being muted.
      const mutedAt = group.view.muted[message.pubkey];
      if (mutedAt !== undefined && message.created_at >= mutedAt) continue;
      // Channels: only admins post.
      if (channelHides({ since: group.view.channel, admins: group.view.staff }, message.pubkey, message.kind, message.created_at)) continue;
    }
    let list = buckets.get(message.conversationId);
    if (!list) buckets.set(message.conversationId, (list = []));
    const members = message.via ? groupContexts.get(message.conversationId)?.view.members : undefined;
    list.push(withOpened(resolveEmoji(message), opened, (pubkey) => pubkey === me || (members ? members.includes(pubkey) : message.conversationId.split(',').includes(pubkey))));
  }

  const conversations: Conversation[] = [];
  const topicsRead = topicCursors(prefs);
  const seen = new Set<string>();
  const build = (id: string, list: ChatMessage[], group: GroupContext | undefined) => {
    seen.add(id);
    const inputs: BuiltInputs = {
      list: [...list], me, follows, group,
      cleared: prefs.cleared?.[id], hidden: prefs.hidden, read: prefs.read[id], firstSeen: prefs.firstSeen, readIds: prefs.readIds?.[id], invite: prefs.invite, topicsRead: topicsRead.get(id),
    };
    const before = built.get(id);
    if (before && sameInputs(before.inputs, inputs)) return before.conversation;
    const conversation = buildConversation(id, list, me, follows, prefs, group);
    built.set(id, { inputs, conversation });
    return conversation;
  };
  for (const [id, list] of buckets) {
    const group = groupContexts.get(id);
    const conversation = build(id, list, group);
    if (conversation.messages.length > 0 || group) conversations.push(conversation);
  }
  // Groups show up in the list even before the first message.
  for (const [id, group] of groupContexts) {
    if (!buckets.has(id)) conversations.push(build(id, [], group));
  }
  for (const id of built.keys()) if (!seen.has(id)) built.delete(id);

  const pinned = new Map(prefs.pinned.map((id, index) => [id, index]));
  return conversations.sort((a, b) => {
    const pa = pinned.get(a.id);
    const pb = pinned.get(b.id);
    if (pa !== undefined || pb !== undefined) {
      if (pa === undefined) return 1;
      if (pb === undefined) return -1;
      return pa - pb;
    }
    return b.lastActivity - a.lastActivity;
  });
}

/* -------------------------------------------------------------------------- */
/*                                 Decryption                                 */
/* -------------------------------------------------------------------------- */

async function decryptLegacy(signer: NostrSigner, event: NostrEvent, me: string): Promise<ChatMessage | undefined> {
  if (event.kind === DM_KIND.legacy) {
    if (!signer.nip04) return undefined;
    const other = legacyPeer(event, me);
    if (!other) return undefined;
    const content = await signer.nip04.decrypt(other, event.content);
    return {
      id: event.id,
      pubkey: event.pubkey,
      created_at: event.created_at,
      kind: DM_KIND.legacy,
      ...decodeBasicEmoji(content, event.tags),
      protocol: 'nip04',
      conversationId: other === me ? me : other,
    };
  }

  return undefined;
}

type NostrPool = ReturnType<typeof useNostr>['nostr'];

/**
 * Keep a live subscription open (reconnecting if needed) and page through history.
 * Resolves once history is loaded; the live part runs until `signal` aborts.
 */
async function streamFeed(
  nostr: NostrPool,
  opts: {
    relays: string[];
    signal: AbortSignal;
    history: NostrFilter[];
    live: NostrFilter[];
    isKnown: (id: string) => boolean;
    onEvent: (event: NostrEvent) => void | Promise<void>;
  },
): Promise<void> {
  const { relays, signal } = opts;
  void (async () => {
    while (!signal.aborted) {
      try {
        for await (const msg of nostr.req(opts.live, { signal, relays })) {
          if (msg[0] === 'EVENT') void opts.onEvent(msg[2]);
        }
      } catch {
        // Connection dropped; retry below.
      }
      if (signal.aborted) break;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  })();

  for (const filter of opts.history) {
    let until: number | undefined;
    for (let page = 0; page < 12 && !signal.aborted; page++) {
      const events = await nostr.query([{ ...filter, limit: 300, ...(until !== undefined ? { until } : {}) }], {
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        relays,
      });
      if (signal.aborted || events.length === 0) break;
      const fresh = events.filter((event) => !opts.isKnown(event.id));
      await Promise.all(fresh.map((event) => opts.onEvent(event)));
      if (fresh.length === 0) break;
      const oldest = Math.min(...events.map((event) => event.created_at));
      if (until !== undefined && oldest >= until) break;
      until = oldest - 1;
    }
  }
}

/* -------------------------------------------------------------------------- */
/*                                  Provider                                  */
/* -------------------------------------------------------------------------- */

export function DMProvider({ children }: { children: ReactNode }) {
  const { user } = useCurrentUser();
  // Remount the engine per account so no state leaks between logins.
  return (
    <DMEngine key={user?.pubkey ?? 'anonymous'} user={user}>
      {children}
    </DMEngine>
  );
}

function DMEngine({ user, children }: { user: NUser | undefined; children: ReactNode }) {
  const me = user?.pubkey;
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const { config } = useAppContext();
  const { settings } = useChatSettings();
  const compressVideos = settings.compressVideos;
  const defaultTimer = settings.defaultTimer;
  const pack = useCustomEmoji();
  const { triggerBuzz, triggerEffect } = useBuzz();
  const discoveryRelays = useDiscoveryRelays();
  const follows = useFollows(me);
  const blocked = useBlockedSet();
  const myRelays = useQuery({ ...dmRelayInfoQueryOptions(nostr, me ?? '', discoveryRelays), enabled: !!me });

  const [store] = useState(() => new MessageStore(me));
  // Start reading the on-device cache right away so chats render before any relay answers.
  const [cachedRecords] = useState(() => (me ? loadCachedMessages(me) : Promise.resolve([])));
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [status, setStatus] = useState<DMStatus>(me ? 'loading' : 'idle');
  const [synced, setSynced] = useState(false);
  const [prefs, setPrefs] = useState<DMPrefs>(() => loadPrefs(me));
  const { locked: lockedIds, open: lockOpen } = useChatLock(me);
  const [security] = useState(() => new ChatSecurityPreferences(me));
  const choices = useSyncExternalStore(security.subscribe, security.getSnapshot);
  const [activeConversationId, setActiveId] = useState<string>();
  /** The topic on screen in that chat: what is sent from there belongs to it. */
  const openTopic = useRef<{ chat?: string; topic?: string }>({});
  const setActiveConversationId = useCallback((chat: string | undefined, topic?: string) => {
    openTopic.current = { chat, topic };
    setActiveId(chat);
  }, []);
  const topicForSending = useCallback((chat: string, topic?: string): string =>
    topic ?? (openTopic.current.chat === chat ? openTopic.current.topic : undefined) ?? GENERAL, []);
  const topicTags = useCallback((chat: string, topic?: string): string[][] => {
    const id = topicForSending(chat, topic);
    return id ? [[TOPIC_TAG, id]] : [];
  }, [topicForSending]);
  /** Chat id -> who is typing there, since when, and when the signal runs out. */
  const [typing, setTyping] = useState<Record<string, { who: string; at: number; expires: number }>>({});
  useEffect(() => {
    const ends = Object.values(typing).map((entry) => entry.expires);
    if (!ends.length) return;
    const timer = setTimeout(() => setTyping((current) => {
      const now = Date.now() / 1000;
      return Object.fromEntries(Object.entries(current).filter(([, entry]) => entry.expires > now));
    }), Math.max(0, Math.min(...ends) * 1000 - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [typing]);
  /** "Now" for disappearing messages; moves forward when the next one expires. */
  const [clock, setClock] = useState(nowSeconds);
  /** Keys for nostr.buzz groups (persisted; also restored from invites in DM history). */
  const [keyring, setKeyring] = useState<GroupKeyring>(() => loadKeyring(me));
  /** Latest decrypted state per group (`removed` when it's encrypted for a key we don't have). */
  const [groupStates, setGroupStates] = useState<Map<string, GroupState | 'removed'>>(() => new Map());
  /** created_at of the newest group state applied, per group. */
  const groupStateAt = useRef(new Map<string, number>());

  /** Gift wrap / kind 4 ids already handled this session (or cached). */
  const knownIds = useRef(new Set<string>());
  /** Signed kind 4 events kept around so failed legacy sends can be retried. */
  const legacyEvents = useRef(new Map<string, NostrEvent>());
  const seenCallPhases = useRef(new Set<string>());
  const seenBuzzes = useRef(new Set<string>());
  const lastBuzzAt = useRef(new Map<string, number>());
  const lastEffectAt = useRef(new Map<string, number>());
  const startedAt = useRef(0);

  useEffect(() => {
    if (me) savePrefs(me, prefs);
  }, [me, prefs]);

  useEffect(() => {
    if (me) saveKeyring(me, keyring);
  }, [me, keyring]);

  const activeGroups = useMemo(() => Object.values(keyring).filter(isActiveGroup), [keyring]);

  /** People who joined a group with an invite link (announced through the current key). */
  const groupJoiners = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const message of snapshot) {
      if (!message.via || !isGroupJoin(message)) continue;
      if (keyring[message.conversationId]?.current !== message.via) continue;
      const list = map.get(message.conversationId) ?? [];
      if (!list.includes(message.pubkey)) list.push(message.pubkey);
      map.set(message.conversationId, list);
    }
    return map;
  }, [snapshot, keyring]);

  /** What admins did in each group, oldest first (see lib/groups/roles.ts). */
  const groupActions = useMemo(() => {
    const map = new Map<string, ChatMessage[]>();
    for (const message of snapshot) {
      if (message.kind !== GROUP_ACTION_KIND || !message.via) continue;
      const retiredAt = keyring[message.conversationId]?.epochs[message.via]?.retiredAt;
      if (retiredAt !== undefined && message.created_at > retiredAt + 60) continue;
      const list = map.get(message.conversationId);
      if (list) list.push(message);
      else map.set(message.conversationId, [message]);
    }
    for (const list of map.values()) list.sort(byTime);
    return map;
  }, [snapshot, keyring]);

  /** The signed states, with what admins without the group key did since. */
  const currentStates = useMemo(() => new Map([...groupStates].map(([id, state]) =>
    [id, state === 'removed' ? state : applyActions(state, groupActions.get(id) ?? [])] as const)), [groupStates, groupActions]);

  const groupContexts = useMemo(() => {
    const map = new Map<string, GroupContext>();
    for (const keys of activeGroups) {
      const state = currentStates.get(keys.id);
      const current = state && state !== 'removed' ? state : undefined;
      const muted = current?.muted ?? {};
      const roles = current?.roles ?? {};
      const staff = [...new Set([...(current?.admins ?? []), ...Object.keys(roles).filter((p) => roles[p].length > 0)])];
      // Full admin = holds the group key and is still listed as one.
      const isAdmin = !!keys.identitySecret && (!current || (!!me && current.admins.includes(me)));
      const mine = (me && roles[me]) || [];
      map.set(keys.id, {
        keys,
        view: {
          id: keys.id,
          name: current?.name ?? keys.name ?? t('Group'),
          about: current?.about,
          picture: current?.picture,
          members: [...new Set([...(current?.members ?? (me ? [me] : [])), ...(groupJoiners.get(keys.id) ?? [])])],
          admins: current?.admins ?? [],
          muted,
          pinned: current?.pinned ?? [],
          roles,
          staff,
          former: current?.former ?? {},
          isAdmin,
          can: Object.fromEntries(RIGHTS.map((right) => [right, state !== 'removed' && (isAdmin || mine.includes(right))])) as Record<Right, boolean>,
          isMuted: !!me && muted[me] !== undefined,
          channel: current?.channel,
          slow: current?.slow,
          slowForMe: me && staff.includes(me) ? 0 : current?.slow ?? 0,
          topics: (current ?? keys).topics ?? [],
          readOnly: state === 'removed' || (!!me && muted[me] !== undefined) ||
            (current?.channel !== undefined && !(!!me && staff.includes(me))),
          removed: state === 'removed',
          loaded: state !== undefined,
        },
      });
    }
    return map;
  }, [activeGroups, currentStates, groupJoiners, me]);

  /**
   * The group's state is locked with a key this device doesn't have: the key was changed, and the
   * new one is left for every member who is still in. Finding it restarts the group feed, which
   * reads the state again. Nothing there for us means we were removed.
   */
  const lookForGroupKey = useCallback(async (state: NostrEvent, keys: GroupKeys) => {
    if (!user) return;
    const isNewest = () => groupStateAt.current.get(state.pubkey) === state.created_at;
    const relays = uniqueRelays([...keys.relays, ...DEFAULT_INBOX_RELAYS]);
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 5000));
      if (!isNewest()) return;
      let answered = false;
      const events = await queryRelays(nostr, relays, [{ kinds: [GROUP_KEYS_KIND], authors: [state.pubkey], '#d': GROUP_KEYS_D_TAGS }],
        new AbortController().signal, { onAnswer: () => { answered = true; } });
      const found = await findGroupKey(events, state.pubkey, user.pubkey, user.signer);
      if (!isNewest()) return;
      if (found && !keys.epochs[found.epochPubkey]) {
        setKeyring((current) => mergeInvite(current, { ...found, relays: [] }));
        return;
      }
      // Without an answer, being removed is only a guess: ask again.
      if (answered) break;
      if (attempt === 3) return;
    }
    setGroupStates((previous) => new Map(previous).set(state.pubkey, 'removed'));
  }, [user, nostr]);

  /** Apply a group state event if it's newer than what we have. */
  const applyGroupState = useCallback((event: NostrEvent, keys: GroupKeys) => {
    if (event.created_at < (groupStateAt.current.get(event.pubkey) ?? 0)) return;
    groupStateAt.current.set(event.pubkey, event.created_at);
    const result = decryptGroupState(event, keys);
    if (result === 'removed') {
      void lookForGroupKey(event, keys);
      return;
    }
    setGroupStates((previous) => new Map(previous).set(event.pubkey, result));
    // Remember the latest name and topics so the chat shows them right away next time.
    setKeyring((current) =>
      current[event.pubkey] && (current[event.pubkey].name !== result.name || JSON.stringify(current[event.pubkey].topics) !== JSON.stringify(result.topics))
        ? { ...current, [event.pubkey]: { ...current[event.pubkey], name: result.name, topics: result.topics } }
        : current,
    );
  }, [lookForGroupKey]);

  // Read by callbacks that live for the whole session (group invites from blocked people are ignored).
  const blockedRef = useRef(blocked);
  useEffect(() => {
    blockedRef.current = blocked;
  }, [blocked]);

  const rememberInvites = useCallback((messages: ChatMessage[]) => {
    const invites = messages
      .filter((message) => message.pubkey === me || !blockedRef.current.has(message.pubkey))
      .map(parseInvite)
      .filter((invite) => invite !== undefined);
    if (invites.length > 0) setKeyring((current) => invites.reduce(mergeInvite, current));
  }, [me]);

  const followSet = useMemo(() => new Set(follows.data ?? []), [follows.data]);

  const writeRelays = useMemo(
    () => uniqueRelays(config.relayMetadata.relays.filter((relay) => relay.write).map((relay) => relay.url)),
    [config.relayMetadata],
  );

  const inboxRelays = myRelays.data?.inbox;
  const readRelaysKey = useMemo(
    () =>
      uniqueRelays([
        ...(inboxRelays?.length ? inboxRelays : DEFAULT_INBOX_RELAYS),
        ...config.relayMetadata.relays.filter((relay) => relay.read).map((relay) => relay.url),
      ]).join('|'),
    [inboxRelays, config.relayMetadata],
  );

  const basicHistory = useMemo(() => new Set([...choices].filter(([peer, choice]) =>
    choice.basicHistory && isDirectPeer(me, peer, !!keyring[peer])).map(([peer]) => peer)), [choices, me, keyring]);
  const basicPeers = useMemo(() => [...basicHistory].filter(peer => choices.get(peer)?.mode === 'basic').sort(), [basicHistory, choices]);
  const legacyPeerKey = settings.legacyDMs ? '' : basicPeers.join(',');
  const resolveEmoji = useMemo(() => legacyEmojiResolver(pack), [pack]);
  const opened = useMemo(() => collectOpened(snapshot), [snapshot]);
  useEffect(() => {
    for (const message of snapshot) if (liveNoteId(message)) noteLive(message);
  }, [snapshot]);
  const conversations = useMemo(
    () => (me ? buildConversations(snapshot, me, followSet, prefs, settings.legacyDMs, basicHistory, groupContexts, blocked, clock, resolveEmoji, opened) : []),
    [snapshot, me, followSet, prefs, settings.legacyDMs, basicHistory, groupContexts, blocked, clock, resolveEmoji, opened],
  );

  // Disappearing messages: wake up when the next one expires, then drop expired ones from memory and disk.
  useEffect(() => {
    if (!me) return;
    let next = Infinity;
    const expired: ChatMessage[] = [];
    for (const message of snapshot) {
      const expiration = expirationOf(message);
      if (expiration === undefined) continue;
      if (expiration <= clock) expired.push(message);
      else next = Math.min(next, expiration);
    }
    if (expired.length > 0) {
      for (const message of expired) store.remove(message);
      void deleteExpiredMessages(me, clock);
    }
    if (next === Infinity) return;
    // setTimeout can't wait longer than ~24 days; check again at least every 6 hours.
    const delay = Math.min((next - nowSeconds()) * 1000 + 500, 6 * 60 * 60 * 1000);
    const timer = setTimeout(() => setClock(nowSeconds()), Math.max(0, delay));
    return () => clearTimeout(timer);
  }, [snapshot, clock, me, store]);

  /** Each chat's disappearing messages timer, read by senders without re-creating them. */
  const timersRef = useRef(new Map<string, number>());

  const conversationMap = useMemo(() => new Map(conversations.map((c) => [c.id, c])), [conversations]);
  const getChatSecurityMode = useCallback((id: string): ChatSecurityMode =>
    isDirectPeer(me, id, !!keyring[id]) ? security.getSnapshot().get(id)?.mode ?? 'automatic' : 'automatic', [me, keyring, security]);
  const setChatSecurityMode = useCallback((id: string, mode: ChatSecurityMode) => {
    if (isDirectPeer(me, id, !!keyring[id])) security.set(id, mode);
  }, [me, keyring, security]);
  const usesBasicSecurity = useCallback((id: string) => {
    if (!isDirectPeer(me, id, !!keyring[id])) return false;
    return outgoingProtocol(getChatSecurityMode(id), settings.legacyDMs, conversationMap.get(id)?.lastIncomingProtocol) === 'nip04';
  }, [me, keyring, conversationMap, getChatSecurityMode, settings.legacyDMs]);

  // Signers, file uploads and relay discovery can complete after a mode or account switch.
  const currentProtocol = useRef<typeof usesBasicSecurity | undefined>(undefined);
  useLayoutEffect(() => {
    currentProtocol.current = usesBasicSecurity;
    return () => { currentProtocol.current = undefined; };
  }, [usesBasicSecurity]);
  const assertActiveSigner = useCallback((protocol: DMProtocol) => {
    if (!user || !currentProtocol.current) throw new Error(t('This account is no longer active.'));
    if (protocol === 'nip04' && !user.signer.nip04?.encrypt) throw new Error(t('Your signer does not support Basic security.'));
    if (protocol === 'nip17' && !user.signer.nip44?.encrypt) throw new Error(NIP44_UNSUPPORTED);
  }, [user]);
  const assertProtocol = useCallback((id: string, protocol: DMProtocol, kind?: number) => {
    assertActiveSigner(protocol);
    // Calls have their own transport and must remain answerable across chat mode changes.
    if (kind !== DM_KIND.call && currentProtocol.current?.(id) !== (protocol === 'nip04')) {
      throw new Error(protocol === 'nip04' ? t('Select Basic security to send this message.') : t('This action requires Enhanced security.'));
    }
  }, [assertActiveSigner]);
  useEffect(() => {
    timersRef.current = new Map(conversations.map((c) => [c.id, c.disappearAfter]));
  }, [conversations]);

  /* ----------------------------- incoming events ---------------------------- */

  /** A "typing" pulse: sent to the account in a direct chat, or to a group (`groupId`). */
  const receiveTyping = useEffectEvent((rumor: Rumor, groupId?: string) => {
    const peer = rumor.pubkey;
    if (peer === me || blocked.has(peer)) return;
    const recipients = rumor.tags.filter(([name]) => name === 'p');
    if (recipients.length !== 1 || recipients[0][1] !== (groupId ?? me)) return;
    if (rumor.content !== 'typing' || !rumor.tags.some(([name, value]) => name === 'd' && value === 'typing')) return;
    const now = nowSeconds();
    const expires = Math.min(now, rumor.created_at) + TYPING_SECONDS;
    if (expires <= now || rumor.created_at > now + TYPING_SECONDS) return;
    const chat = groupId ?? peer;
    setTyping((current) => current[chat]?.who === peer && current[chat].at >= rumor.created_at
      ? current : { ...current, [chat]: { who: peer, at: rumor.created_at, expires } });
  });

  /** Notifications make no sound: switched off, or inside the quiet hours. */
  const silentAlerts = () => !settings.notificationSound || isQuiet(quietHoursOf(settings));

  const handleIncoming = useEffectEvent((message: ChatMessage) => {
    const own = prefs.alerts?.[message.conversationId];
    // The sender chose no sound, or the user wants none here: what shows stays the same.
    const silent = isSilentMessage(message) || own?.tone === 'none';
    const playSound = (tone = own?.tone && own.tone !== 'none' ? own.tone : settings.messageTone) => {
      if (!silent && settings.messageSound && !isQuiet(quietHoursOf(settings))) playMessageSound(tone);
    };
    // Reaction delivery alone cannot acknowledge a badge the user has yet to see.
    if (message.kind === DM_KIND.reaction) return;
    if (me) acknowledgeForegroundMessage(me, message.envelopeId ?? message.id, message.created_at);
    if (!me || message.pubkey === me) return;
    // No sound, notification, buzz or ringing from someone the user blocked.
    if (blocked.has(message.pubkey)) return;
    if (message.kind !== DM_KIND.call && covers(prefs.read[message.conversationId] ?? 0, prefs.readIds?.[message.conversationId], message.created_at, message.envelopeId ?? message.id)) return;
    const now = nowSeconds();
    // Only react to messages that arrived "live", not to history.
    const isFresh = message.created_at >= startedAt.current - 45 && message.created_at >= now - 120;
    // A muted chat, and one for mentions only, stays quiet except for messages that @mention the user.
    const mentioned = mentionsPubkey(message.content, me);
    if (!isFresh || ((isMutedAt(prefs, message.conversationId, now) || own?.mentions) && !mentioned)) return;

    const conversation = conversationMap.get(message.conversationId);
    const mutedAt = conversation?.group?.muted[message.pubkey];
    if (mutedAt !== undefined && message.created_at >= mutedAt) return;
    const group = conversation?.group;
    if (group && channelHides({ since: group.channel, admins: group.staff }, message.pubkey, message.kind, message.created_at)) return;
    const isKnown =
      followSet.has(message.pubkey) || (conversation ? !conversation.isRequest : false) || (message.conversationId === message.pubkey && answersInvite(message, prefs.invite));
    const author = queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', message.pubkey]);
    const name = displayName(message.pubkey, author?.metadata);
    // Each topic has a notification of its own, which opens it.
    const topic = group?.topics.length ? topicFor(message, group.topics) : undefined;
    const room = topic === undefined ? message.conversationId : topicRoom(message.conversationId, topic);
    if (topic !== undefined && readIn(prefs, room, message)) return;
    const route = conversationRoute(message.conversationId) + topicSearch(topic ?? GENERAL);
    // A visible tab behind another window or app is not being looked at.
    const attending = document.visibilityState === 'visible' && document.hasFocus();

    if (message.kind === DM_KIND.call) {
      // Only a live call rings, and one from a stranger only when they aren't silenced.
      const offer = parseCallOffer(message);
      const stranger = !isKnown && !atTableWith(message.pubkey);
      if (!offer || (stranger && settings.silenceUnknownCallers) || message.via || conversation?.isGroup || now - message.created_at > RING_SECONDS) return;
      emitCallEvent({ kind: 'offer', offer: { ...offer, stranger } });
      if (!attending && settings.notifications) {
        const label = offer.video ? t('📹 Incoming video call') : t('📞 Incoming voice call');
        void showLocalNotification(name, label, message.conversationId, route, silentAlerts());
      }
      return;
    }

    const alertRef = { owner: me, room, at: message.created_at, envelope: message.envelopeId ?? message.id };
    // From a locked chat only "New message" shows, whatever arrived and whoever wrote it.
    if (lockedIds.has(message.conversationId) && !(attending && activeConversationId === message.conversationId)) {
      if (!VISIBLE_KINDS.has(message.kind) || !isKnown || isGroupJoin(message)) return;
      if (!attending && settings.notifications) {
        void showLocalNotification(t('New message'), '', 'nostr-buzz-message', '/', silent || silentAlerts(), alertRef);
        if (getDelivery() !== 'off') return;
      }
      // Its own sound would tell which chat it is.
      playSound(settings.messageTone);
      return;
    }
    if (isBuzz(message)) {
      if (seenBuzzes.current.has(message.id)) return;
      seenBuzzes.current.add(message.id);
      if (!isKnown && !settings.buzzFromStrangers) return;
      const effect = chatEffect(message);
      const from = { from: message.pubkey, conversationId: message.conversationId };
      if (effect) triggerEffect(effect, { ...from, messageId: getReplyTarget(message) });
      else triggerBuzz(from);
      if (!attending && settings.notifications) {
        // The bomb and the fireworks show their drawn picture as the icon, not an emoji in the title.
        const drawn = effect && effectPicture(effect);
        const title = drawn ? name : `${effect ? effectMark(effect) : '🐝'} ${name}`;
        void showLocalNotification(title, effect ? effectShout(effect) : 'BUZZ!!!', room, route, silentAlerts(), alertRef, drawn);
      }
      return;
    }

    if (!VISIBLE_KINDS.has(message.kind) || !isKnown || isGroupJoin(message)) return;
    if (attending && activeConversationId === message.conversationId) return;
    // Away from the app the notification makes the sound; inside it, the in-app tone does.
    if (!attending && settings.notifications) {
      const nameOf = (pubkey: string) =>
        displayName(pubkey, queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata);
      const body = settings.notificationPreviews ? readableMentions(messagePreview(message), nameOf) : t('New message');
      void showLocalNotification(name, body, room, route, silent || silentAlerts(), alertRef);
      if (getDelivery() !== 'off') return;
    }
    playSound();
  });

  const ringRoomOffer = useEffectEvent((rumor: Rumor, event: Extract<ReturnType<typeof parseRoomCall>, { kind: 'offer' }>, group?: { id: string; name: string }) => {
    const peer = event.offer.from;
    if (!me || peer === me || blocked.has(peer) || !freshRoomCall(rumor, nowSeconds())) return;
    const conversation = conversationMap.get(peer);
    const following = queryClient.getQueryData<string[]>(['nostr', 'follows', me]);
    // Like a phone, anyone can ring unless the user silenced unknown callers. Someone they are
    // playing a game with right now is not one.
    const known = following?.includes(peer) || (conversation && !conversation.isRequest) || atTableWith(peer);
    const silenced = !known && settings.silenceUnknownCallers;
    // The group's message about the call is there either way.
    if (group && (silenced || isMutedAt(prefs, peer, nowSeconds()) || isMutedAt(prefs, group.id, nowSeconds()))) return;
    if (silenced || isMutedAt(prefs, peer, nowSeconds())) {
      void saveCallResult(me, event.offer.callId, { end: silenced ? 'silenced' : 'missed' });
      emitCallEvent({ kind: 'quiet-offer', offer: event.offer });
      return;
    }
    emitCallEvent({ kind: 'offer', offer: { ...event.offer, stranger: !known, groupName: group?.name } });
    if (settings.notifications && (document.visibilityState !== 'visible' || !document.hasFocus())) {
      const author = queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', peer]);
      const name = displayName(peer, author?.metadata);
      void showLocalNotification(group ? `${name} · ${group.name}` : name, event.offer.video ? t('📹 Incoming video call') : t('📞 Incoming voice call'),
        peer, conversationRoute(group?.id ?? peer), silentAlerts());
    }
  });

  const groupNow = useEffectEvent((id: string) => conversationMap.get(id)?.group);

  const receiveRoom = useEffectEvent(async (rumor: Rumor, envelope: NostrEvent, lifetime: AbortSignal) => {
    if (!me || !freshRoomCall(rumor, nowSeconds()) || isExpired(rumor, nowSeconds())) return;
    const peer = roomCallPeer(rumor, me);
    if (!peer || !isDirectPeer(me, peer, !!keyring[peer]) || blocked.has(peer)) return;
    const event = parseRoomCall(rumor, me);
    if (!event) return;
    if (envelope.kind === 1059) acknowledgeForegroundMessage(me, envelope.id, rumor.created_at);
    const callId = event.kind === 'offer' ? event.offer.callId : event.signal.callId;
    // A call can go on hold more than once.
    const again = rumor.content === 'hold' || rumor.content === 'resume';
    const phaseKey = [peer, callId, rumor.pubkey, rumor.content, again ? rumor.id : ''].join('/');
    const seen = seenCallPhases.current;
    if (seen.has(phaseKey)) return;
    seen.add(phaseKey);
    if (seen.size > 512) seen.delete(seen.values().next().value!);

    if (event.kind === 'signal') {
      if (event.signal.type !== 'ringing') await updateCallWake(me, peer, callId, 'close');
      if (!lifetime.aborted && !blockedRef.current.has(peer)) emitCallEvent(event);
      return;
    }
    if (event.offer.group?.moves) {
      if (rumor.pubkey !== me) emitCallEvent(event);
      return;
    }
    if (event.offer.group?.chat) {
      // The call's message in the group is its record. Someone who is not in the group can't call it.
      const { chat } = event.offer.group;
      if (rumor.pubkey === me || !keyring[chat]) return;
      // A notification may open the app before the group's members have loaded.
      let view = groupNow(chat);
      for (let wait = 0; wait < 40 && !view?.members.includes(peer) && !lifetime.aborted; wait++) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        view = groupNow(chat);
      }
      if (!view || view.removed || view.channel !== undefined || !view.members.includes(peer)) return;
      if (follows.isPending) await queryClient.getQueryCache().find({ queryKey: ['nostr', 'follows', me], exact: true })?.promise?.catch(() => undefined);
      if (await updateCallWake(me, peer, callId, 'check') && !lifetime.aborted) ringRoomOffer(rumor, event, { id: view.id, name: view.name });
      return;
    }
    const history = roomCallHistory(event.offer, rumor.pubkey === me ? peer : me, expirationOf(rumor));
    const message: ChatMessage = { ...history, protocol: 'nip17', conversationId: peer };
    store.upsert([message]);
    // Cache the metadata under its own id. A cold notification open must still be able to open the wake envelope.
    void saveCachedMessages(me, [{ eventId: 'local:' + history.id, message }]);
    if (rumor.pubkey === me) return;
    // A notification may open the app before its follow list has loaded.
    if (follows.isPending) await queryClient.getQueryCache().find({ queryKey: ['nostr', 'follows', me], exact: true })?.promise?.catch(() => undefined);
    if (await updateCallWake(me, peer, callId, 'check') && !lifetime.aborted) ringRoomOffer(rumor, event);
  });

  /* ------------------------ load history + live updates --------------------- */

  // Relays that never answer must not hold the chat list on its loading rows: after a few
  // seconds show what there is (the sync carries on and fills in whatever arrives).
  useEffect(() => {
    if (!me) return;
    const timer = window.setTimeout(() => setStatus(current => (current === 'loading' ? 'ready' : current)), 8000);
    return () => window.clearTimeout(timer);
  }, [me]);

  // Hydrate from IndexedDB immediately (doesn't wait for relay discovery).
  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    void cachedRecords.then((records) => {
      if (cancelled) return;
      for (const record of records) knownIds.current.add(record.eventId);
      // Disappearing messages that expired while the app was closed are not shown again.
      const now = nowSeconds();
      // A text that was still being sent, or had failed, when the app closed comes back as
      // "not delivered" with Retry, unless its delivered copy is here too.
      const { messages, sent } = restoreCached(records, now);
      for (const eventId of sent) void deleteCachedMessage(me, eventId);
      store.upsert(messages, true);
      rememberInvites(messages);
      if (records.length > 0) setStatus('ready');
    });
    return () => {
      cancelled = true;
    };
  }, [me, cachedRecords, store, rememberInvites]);

  const secret = useLocalSecret(me);
  useEffect(() => {
    if (!user || !me || myRelays.isLoading) return;

    const signer = user.signer;
    const controller = new AbortController();
    const { signal } = controller;
    const relays = readRelaysKey.split('|').filter(Boolean);
    const limit = createLimiter(user.method === 'nsec' ? 8 : 3);
    const unwrapper = createUnwrapper(signer, secret);
    const legacy = settings.legacyDMs;
    const peers = legacyPeerKey ? legacyPeerKey.split(',') : [];
    const scopedLegacy = legacyFilters(me, legacy, peers);
    const processing = new Set<string>();
    const pendingCache: { eventId: string; message: ChatMessage }[] = [];
    const linkedId = new URLSearchParams(window.location.search).get('callWrap');
    const wakeId = linkedId && /^[a-f0-9]{64}$/.test(linkedId) ? linkedId : undefined;
    let finishWakeLookup = () => {};
    // Give the notification the user tapped first choice of the call screen.
    // Other messages and terminal call signals can still arrive during discovery.
    const wakeReady = wakeId ? new Promise<void>(resolve => {
      const timeout = window.setTimeout(resolve, 5000);
      finishWakeLookup = () => { window.clearTimeout(timeout); resolve(); };
    }) : undefined;

    const flushCache = () => {
      if (pendingCache.length > 0) void saveCachedMessages(me, pendingCache.splice(0));
    };
    const flushTimer = setInterval(flushCache, 1500);
    startedAt.current = nowSeconds();

    const recentSignals = new Set<string>();
    const process = async (event: NostrEvent) => {
      if (signal.aborted || knownIds.current.has(event.id) || processing.has(event.id)) return;
      if (event.kind === DM_KIND.legacy) {
        const peer = legacyPeer(event, me);
        if (!peer || (!legacy && !peers.includes(peer))) return;
      }
      const live = event.kind === EPHEMERAL_WRAP_KIND;
      if (live && recentSignals.has(event.id)) return;
      processing.add(event.id);
      try {
        let message: ChatMessage | undefined;
        if (live || event.kind === 1059) {
          if (isStoryGiftWrap(event) || isSubscriberPostWrap(event)) return;
          if (!event.tags.some(([name, value]) => name === 'p' && value === me) || isExpired(event, nowSeconds())) return;
          const rumor = await limit(() => unwrapper.open(event));
          if (signal.aborted) return;
          if (wakeReady && event.id !== wakeId && (
            (rumor.kind === ROOM_CALL_KIND && rumor.content === 'offer') ||
            (rumor.kind === DM_KIND.call && rumor.content)
          )) {
            await wakeReady;
            if (signal.aborted) return;
          }
          if (rumor.kind === ROOM_CALL_KIND) {
            await receiveRoom(rumor, event, signal);
            return;
          }
          if (live) {
            if (rumor.kind === STATUS_KIND) receiveTyping(rumor);
            noteLive(rumor);
            const callSignal = parseCallSignal(rumor);
            if (callSignal) emitCallEvent({ kind: 'signal', signal: callSignal });
            return;
          }
          if (!NIP17_KINDS.has(rumor.kind)) return;
          const participants = getParticipants(rumor);
          if (!participants.includes(me) || participants.length > MAX_GROUP_PARTICIPANTS + 1) return;
          message = { ...rumor, envelopeId: event.id, protocol: 'nip17', conversationId: conversationIdFromParticipants(participants, me) };
        } else {
          message = await limit(() => decryptLegacy(signer, event, me));
        }
        if (!message || signal.aborted) return;
        pendingCache.push({ eventId: event.id, message });
        store.upsert([message]);
        rememberInvites([message]);
        handleIncoming(message);
      } catch (error) {
        if (!signal.aborted) console.debug('Could not decrypt DM', event.id, error);
      } finally {
        if (event.id === wakeId) finishWakeLookup();
        processing.delete(event.id);
        if (live) {
          recentSignals.add(event.id);
          if (recentSignals.size > 512) recentSignals.delete(recentSignals.values().next().value!);
        } else if (!signal.aborted) knownIds.current.add(event.id);
      }
    };

    const onCallWake = (message: MessageEvent<WorkerMessage>) => {
      if (message.origin !== location.origin || message.data?.type !== 'call-wake' || message.data.owner !== me) return;
      const wrap = message.data.envelope;
      if (wrap?.kind !== 1059 || isExpired(wrap, nowSeconds()) || !verifyEvent(wrap) ||
          !wrap.tags.some(([name, value]) => name === 'p' && value === me)) return;
      message.ports[0]?.postMessage(true);
      void process(wrap);
    };
    navigator.serviceWorker?.addEventListener('message', onCallWake);

    const paginate = async (filter: NostrFilter) => {
      let until: number | undefined;
      for (let page = 0; page < 12 && !signal.aborted; page++) {
        const events = await nostr.query([{ ...filter, limit: 300, ...(until !== undefined ? { until } : {}) }], {
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
          relays,
        });
        if (signal.aborted || events.length === 0) break;
        const fresh = events.filter((event) => !knownIds.current.has(event.id));
        await Promise.all(fresh.map(process));
        // Everything older is already cached from a previous session.
        if (fresh.length === 0 && !filter.kinds?.includes(DM_KIND.legacy)) break;
        const oldest = Math.min(...events.map((event) => event.created_at));
        if (until !== undefined && oldest >= until) break;
        until = oldest - 1;
      }
    };

    const subscribe = async () => {
      const filters: NostrFilter[] = [
        { kinds: [1059], '#p': [me], since: nowSeconds() - TWO_DAYS - 600 },
        // Call, typing and live location signals arrive only on the live subscription.
        { kinds: [EPHEMERAL_WRAP_KIND], '#p': [me], since: nowSeconds() - TWO_DAYS - 600 },
      ];
      filters.push(...scopedLegacy.map(filter => ({ ...filter, since: nowSeconds() - 60 })));
      while (!signal.aborted) {
        try {
          for await (const msg of nostr.req(filters, { signal, relays })) {
            if (msg[0] === 'EVENT') void process(msg[2]);
          }
        } catch {
          // Connection dropped; retry below.
        }
        if (signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    };

    (async () => {
      // Make sure cached gift wraps are marked as known before asking relays.
      const cached = await cachedRecords;
      if (signal.aborted) return;
      for (const record of cached) knownIds.current.add(record.eventId);

      void subscribe();

      // A notification tap gets priority over decrypting a full inbox on cold start.
      if (wakeId && !knownIds.current.has(wakeId)) {
        void (async () => {
          const cached = await pushGet('tappedCall');
          if (signal.aborted) return;
          if (cached?.id === wakeId && cached.kind === 1059 && !isExpired(cached, nowSeconds()) &&
              cached.tags.some(([name, value]) => name === 'p' && value === me) && verifyEvent(cached)) return process(cached);
          const events = await nostr.query([{ ids: [wakeId], kinds: [1059], '#p': [me], limit: 1 }], {
            relays, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
          });
          const target = events.find(event => event.id === wakeId && event.kind === 1059);
          if (target) return process(target);
          if (!processing.has(wakeId)) finishWakeLookup();
        })().catch(() => { if (!processing.has(wakeId)) finishWakeLookup(); });
      } else {
        finishWakeLookup();
      }

      const jobs = [paginate({ kinds: [1059], '#p': [me] })];
      jobs.push(...scopedLegacy.map(paginate));
      await Promise.allSettled(jobs);
      flushCache();
      if (!signal.aborted) { setStatus('ready'); setSynced(true); }
    })();

    return () => {
      controller.abort();
      unwrapper.close();
      navigator.serviceWorker?.removeEventListener('message', onCallWake);
      finishWakeLookup();
      clearInterval(flushTimer);
      flushCache();
    };
  }, [user, me, secret, myRelays.isLoading, readRelaysKey, settings.legacyDMs, legacyPeerKey, nostr, store, cachedRecords, rememberInvites]);

  /* ------------------------------ group messages ----------------------------- */

  // Restart the group feed only when the set of group keys or relays changes.
  const groupFeedKey = useMemo(
    () =>
      JSON.stringify(
        activeGroups
          .map((keys) => [keys.id, Object.keys(keys.epochs).sort(), keys.relays])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ),
    [activeGroups],
  );
  const readActiveGroups = useEffectEvent(() => activeGroups);

  useEffect(() => {
    if (!me || groupFeedKey === '[]') return;
    const groups = readActiveGroups();
    const controller = new AbortController();
    const { signal } = controller;

    // Every epoch key we hold (old ones too, for history) → which group and how to decrypt.
    const epochs = new Map<string, { groupId: string; signer: NSecSigner }>();
    for (const keys of groups) {
      for (const [epoch, { secret }] of Object.entries(keys.epochs)) {
        epochs.set(epoch, { groupId: keys.id, signer: new NSecSigner(fromHex(secret)) });
      }
    }
    const byId = new Map(groups.map((keys) => [keys.id, keys]));
    const relays = uniqueRelays([...groups.flatMap((keys) => keys.relays), ...DEFAULT_INBOX_RELAYS]);
    const groupIds = groups.map((keys) => keys.id);
    const pendingCache: { eventId: string; message: ChatMessage }[] = [];
    const flushCache = () => {
      if (pendingCache.length > 0) void saveCachedMessages(me, pendingCache.splice(0));
    };
    const flushTimer = setInterval(flushCache, 1500);

    const onEvent = async (event: NostrEvent) => {
      if (event.kind === GROUP_STATE_KIND) {
        const keys = byId.get(event.pubkey);
        if (keys) applyGroupState(event, keys);
        return;
      }
      if (event.kind === EPHEMERAL_WRAP_KIND) {
        // "Typing" and live locations in a group: never stored, only shown while it is fresh.
        const key = event.tags.find(([name, value]) => name === 'p' && value && epochs.has(value))?.[1];
        const group = key ? epochs.get(key) : undefined;
        if (!group || isExpired(event, nowSeconds())) return;
        try {
          const rumor = await unwrapGiftWrap(group.signer, event);
          if (signal.aborted) return;
          if (rumor.kind === STATUS_KIND) receiveTyping(rumor, group.groupId);
          noteLive(rumor);
        } catch {
          // Not readable with this key: nothing to show.
        }
        return;
      }
      if (event.kind !== 1059 || knownIds.current.has(event.id)) return;
      knownIds.current.add(event.id);
      if (isStoryGiftWrap(event) || isSubscriberPostWrap(event)) return;
      const epoch = event.tags.find(([name, value]) => name === 'p' && value && epochs.has(value))?.[1];
      const target = epoch ? epochs.get(epoch) : undefined;
      if (!epoch || !target) return;
      try {
        const rumor = await unwrapGiftWrap(target.signer, event);
        if (!NIP17_KINDS.has(rumor.kind) && rumor.kind !== GROUP_ACTION_KIND) return;
        if (!rumor.tags.some(([name, value]) => name === 'p' && value === target.groupId)) return;
        const message: ChatMessage = { ...rumor, envelopeId: event.id, protocol: 'nip17', conversationId: target.groupId, via: epoch };
        if (signal.aborted) return;
        pendingCache.push({ eventId: event.id, message });
        store.upsert([message]);
        handleIncoming(message);
      } catch (error) {
        if (!signal.aborted) console.debug('Could not decrypt group message', event.id, error);
      }
    };

    void (async () => {
      const cached = await cachedRecords;
      for (const record of cached) knownIds.current.add(record.eventId);
      if (signal.aborted) return;

      const states = await nostr.query(
        [{ kinds: [GROUP_STATE_KIND], authors: groupIds, '#d': [GROUP_STATE_D] }],
        { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), relays },
      );
      for (const event of states.sort((a, b) => a.created_at - b.created_at)) await onEvent(event);

      await streamFeed(nostr, {
        relays,
        signal,
        history: [{ kinds: [1059], '#p': [...epochs.keys()] }],
        live: [
          { kinds: [1059], '#p': [...epochs.keys()], since: nowSeconds() - TWO_DAYS - 600 },
          { kinds: [EPHEMERAL_WRAP_KIND], '#p': [...epochs.keys()], since: nowSeconds() - TYPING_SECONDS },
          { kinds: [GROUP_STATE_KIND], authors: groupIds, '#d': [GROUP_STATE_D], since: nowSeconds() - 5 },
        ],
        isKnown: (id) => knownIds.current.has(id),
        onEvent,
      });
      flushCache();
    })();

    return () => {
      controller.abort();
      clearInterval(flushTimer);
      flushCache();
    };
  }, [me, groupFeedKey, nostr, store, cachedRecords, applyGroupState]);

  /* ---------------------------------- sending -------------------------------- */

  const relaysFor = useCallback(
    async (pubkey: string, legacy = false): Promise<string[]> => {
      try {
        const info = await queryClient.fetchQuery(dmRelayInfoQueryOptions(nostr, pubkey, discoveryRelays));
        if (!legacy && info.inbox.length > 0) return info.inbox;
        if (info.nip65Read.length > 0) return uniqueRelays([...info.nip65Read, ...DEFAULT_INBOX_RELAYS]);
        if (info.inbox.length > 0) return info.inbox;
      } catch {
        // Fall through to defaults.
      }
      return uniqueRelays([...DEFAULT_INBOX_RELAYS, ...writeRelays]);
    },
    [queryClient, nostr, discoveryRelays, writeRelays],
  );

  /**
   * Keep a text message, or a change to a shared list, on the device from the moment it is sent until it is delivered,
   * so closing the app (or an update) mid-send or after a failure does not lose the text.
   */
  const keepUnsent = useCallback((rumor: Rumor) => {
    const pending = store.get(rumor.id);
    if (me && pending && (rumor.kind === DM_KIND.chat || listNoteId(rumor))) void saveCachedMessages(me, [{ eventId: OUTBOX_PREFIX + rumor.id, message: pending }]);
  }, [me, store]);

  /** Seal + gift wrap a rumor for every recipient (including ourselves) and publish. */
  const deliver = useCallback(
    async (rumor: Rumor, conversationId: string): Promise<boolean> => {
      if (!user || !me) return false;
      const signer = user.signer;
      store.patch(rumor.id, { status: 'sending' });
      keepUnsent(rumor);
      // Offline: no relay can answer. It waits in the outbox and goes out when the network returns.
      if (!navigator.onLine) {
        store.patch(rumor.id, { status: 'failed' });
        return false;
      }

      const others = participantsFromConversationId(conversationId).filter((p) => p !== me);
      let selfWrapId: string | undefined;

      const publishCopy = async (recipient: string) => {
        const seal = await sealForDelivery(signer, rumor, recipient);
        const wrap = wrapSeal(seal, recipient, 1059, expirationOf(rumor));
        // Nothing to alert about: a call's history entry, or a tick in a shared list.
        const noAlert = (rumor.kind === DM_KIND.call && !rumor.content) || rumor.kind === DM_KIND.read;
        if (recipient === me) {
          knownIds.current.add(wrap.id);
          selfWrapId = wrap.id;
        }
        if (recipient === me || noAlert) await quietWraps([wrap.id]);
        const relays = await relaysFor(recipient);
        assertProtocol(conversationId, 'nip17', rumor.kind);
        if (recipient !== me && !noAlert) await pushMessage(wrap, relays, rumor);
        await nostr.event(wrap, { relays, signal: AbortSignal.timeout(15_000) });
      };

      const required = (others.length ? others : [me]).map(publishCopy);
      if (others.length) {
        void publishCopy(me).catch(error => console.debug('DM self-copy failed', error));
      }
      const results = await Promise.allSettled(required);
      const delivered = results.every(result => result.status === 'fulfilled');
      if (!delivered) {
        const failure = results.find((result) => result.status === 'rejected');
        console.warn('DM delivery failed', failure && 'reason' in failure ? failure.reason : undefined);
      }

      store.patch(rumor.id, { status: delivered ? 'sent' : 'failed' });
      const stored = store.get(rumor.id);
      if (delivered && stored) {
        void saveCachedMessages(me, [{ eventId: selfWrapId ?? `local:${rumor.id}`, message: stored }])
          .then(() => deleteCachedMessage(me, OUTBOX_PREFIX + rumor.id));
      }
      return delivered;
    },
    [user, me, store, relaysFor, nostr, assertProtocol, keepUnsent],
  );

  /** nostr.buzz groups: one gift wrap to the group's current epoch key reaches every member. */
  const deliverGroup = useCallback(
    async (rumor: Rumor, groupId: string, override?: GroupKeys): Promise<boolean> => {
      const keys = override ?? keyring[groupId];
      if (!user || !me || !isActiveGroup(keys)) {
        store.patch(rumor.id, { status: 'failed' });
        return false;
      }
      const signer = user.signer;
      store.patch(rumor.id, { status: 'sending' });
      keepUnsent(rumor);
      if (!navigator.onLine) {
        store.patch(rumor.id, { status: 'failed' });
        return false;
      }
      try {
        const seal = await sealForDelivery(signer, rumor, keys.current);
        const wrap = wrapSeal(seal, keys.current, 1059, expirationOf(rumor));
        knownIds.current.add(wrap.id);
        const quiet = isGroupJoin(rumor) || rumor.kind === GROUP_ACTION_KIND || rumor.kind === DM_KIND.read;
        if (quiet) await quietWraps([wrap.id]);
        else await ignoreOwnWraps([wrap.id]);
        const relays = uniqueRelays([...keys.relays, ...DEFAULT_INBOX_RELAYS]).slice(0, 6);
        if (!quiet) await pushMessage(wrap, relays, rumor);
        await nostr.event(wrap, { relays, signal: AbortSignal.timeout(15_000) });
        store.patch(rumor.id, { status: 'sent' });
        const stored = store.get(rumor.id);
        if (stored) void saveCachedMessages(me, [{ eventId: wrap.id, message: stored }]).then(() => deleteCachedMessage(me, OUTBOX_PREFIX + rumor.id));
        return true;
      } catch (error) {
        console.warn('Group delivery failed', error);
        store.patch(rumor.id, { status: 'failed' });
        return false;
      }
    },
    [user, me, keyring, store, nostr, keepUnsent],
  );

  const sendRumor = useCallback(
    async (
      conversationId: string,
      kind: number,
      content: string,
      tagsIn: string[][],
      opts?: { createdAt?: number; local?: Partial<ChatMessage>; ttl?: number; onId?: (id: string) => void },
    ): Promise<boolean> => {
      if (!me) throw new Error(t('You need to be logged in.'));
      assertProtocol(conversationId, 'nip17', kind);
      const groupKeys = keyring[conversationId];
      /** Shows the rumor at once, then seals and sends it. */
      const post = (rumorKind: number, text: string, tagsOf: string[][], at: number, local?: Partial<ChatMessage>, onId?: (id: string) => void) => {
        // Messages and files say which client wrote them. It travels inside the encryption: only the chat sees it.
        const tags = rumorKind === DM_KIND.chat || rumorKind === DM_KIND.file ? withClientTag(tagsOf) : tagsOf;
        if (isActiveGroup(groupKeys)) {
          const rumor = createRumor({ pubkey: me, kind: rumorKind, content: text, tags: [['p', conversationId], ...tags], created_at: at });
          onId?.(rumor.id);
          store.upsert([{ ...rumor, protocol: 'nip17', conversationId, via: groupKeys.current, status: 'sending', ...local }], true);
          return deliverGroup(rumor, conversationId);
        }
        const others = participantsFromConversationId(conversationId).filter((p) => p !== me);
        const pTags = (others.length > 0 ? others : [me]).map((p) => ['p', p]);
        const rumor = createRumor({ pubkey: me, kind: rumorKind, content: text, tags: [...pTags, ...tags], created_at: at });
        onId?.(rumor.id);
        store.upsert([{ ...rumor, protocol: 'nip17', conversationId, status: 'sending', ...local }], true);
        return deliver(rumor, conversationId);
      };

      // Disappearing messages: stamp the expiration (an edit keeps the one it already has).
      const createdAt = opts?.createdAt ?? nowSeconds();
      let ttl = opts?.ttl ?? timersRef.current.get(conversationId);
      if (ttl === undefined) {
        // A new chat one starts takes the default timer from settings. Its timer message goes
        // first, so the other person sees it, and every message from then on disappears.
        const direct = conversationId !== me && !groupKeys;
        ttl = defaultTimer > 0 && direct && (kind === DM_KIND.chat || kind === DM_KIND.file) ? defaultTimer : 0;
        if (ttl > 0) {
          timersRef.current.set(conversationId, ttl);
          const timer = timerMessage(ttl);
          // It goes out with a quiet message as quietly.
          void post(DM_KIND.chat, timer.content, isSilentMessage({ kind, tags: tagsIn }) ? [...timer.tags, SILENT_TAG] : timer.tags, createdAt - 1);
        }
      }
      // A view once message nobody opens goes away by itself, sooner if the chat's timer says so.
      if (kind === DM_KIND.file && tagsIn.some(([name]) => name === VIEW_ONCE_TAG[0])) ttl = Math.min(ttl || VIEW_ONCE_SECONDS, VIEW_ONCE_SECONDS);
      const extraTags =
        ttl > 0 && !tagsIn.some(([name]) => name === 'expiration') ? [...tagsIn, ['expiration', String(createdAt + ttl)]] : tagsIn;
      return post(kind, content, extraTags, createdAt, opts?.local, opts?.onId);
    },
    [me, keyring, store, deliver, deliverGroup, assertProtocol, defaultTimer],
  );

  const publishLegacy = useCallback(
    async (event: NostrEvent, other: string) => {
      if (!me) return;
      store.patch(event.id, { status: 'sending' });
      try {
        const relays = uniqueRelays([...(await relaysFor(other, true)), ...writeRelays]);
        assertProtocol(other, 'nip04');
        await nostr.event(event, { relays, signal: AbortSignal.timeout(15_000) });
        store.patch(event.id, { status: 'sent' });
        const stored = store.get(event.id);
        if (stored) void saveCachedMessages(me, [{ eventId: event.id, message: stored }]);
      } catch (error) {
        console.warn('Legacy DM delivery failed', error);
        store.patch(event.id, { status: 'failed' });
      }
    },
    [me, store, relaysFor, writeRelays, nostr, assertProtocol],
  );

  /** Only the recipient, reply reference, BUZZ and effect markers, a rain's emoji and an effect's proof belong outside a basic DM. */
  const sendLegacy = useCallback(
    async (other: string, content: string, references: ['e' | 't' | typeof PROOF_TAG | typeof RAIN_TAG, string][] = [], emojiTags: string[][] = []) => {
      if (!user || !me) throw new Error(t('You need to be logged in.'));
      assertProtocol(other, 'nip04');
      const signer = user.signer;
      if (!signer.nip04) throw new Error(t('Your signer does not support Basic security.'));
      const plaintext = encodeBasicEmoji(content, emojiTags);
      const ciphertext = await signer.nip04.encrypt(other, plaintext).catch(() => {
        throw new Error(t('Your signer could not encrypt this message with Basic security.'));
      });
      const event = await signer.signEvent({
        kind: DM_KIND.legacy,
        content: ciphertext,
        tags: [['p', other], ...references],
        created_at: nowSeconds(),
      });
      assertProtocol(other, 'nip04');
      if (event.pubkey !== me) throw new Error(t('The signer switched accounts before sending.'));
      knownIds.current.add(event.id);
      legacyEvents.current.set(event.id, event);
      store.upsert(
        [
          {
            id: event.id,
            pubkey: me,
            created_at: event.created_at,
            kind: DM_KIND.legacy,
            ...decodeBasicEmoji(plaintext, event.tags),
            protocol: 'nip04',
            conversationId: other,
            status: 'sending',
          },
        ],
        true,
      );
      await publishLegacy(event, other);
    },
    [user, me, store, publishLegacy, assertProtocol],
  );

  const sendTyping = useCallback(async (peer: string) => {
    if (!user?.signer.nip44 || !me || peer === me || blocked.has(peer) || !settings.shareTyping || usesBasicSecurity(peer)) return;
    const rumor = createRumor({ pubkey: me, kind: STATUS_KIND, content: 'typing', tags: [['p', peer], ['d', 'typing']] });
    try {
      // A group reads with its shared key, so one pulse reaches every member.
      const groupKeys = keyring[peer];
      const group = isActiveGroup(groupKeys) ? groupKeys : undefined;
      const to = group?.current ?? peer;
      const relays = group ? uniqueRelays([...group.relays, ...DEFAULT_INBOX_RELAYS]).slice(0, 6) : await relaysFor(peer);
      const seal = await sealRumor(user.signer, rumor, to);
      if (nowSeconds() >= rumor.created_at + TYPING_SECONDS) return;
      const wrap = wrapSeal(seal, to, EPHEMERAL_WRAP_KIND);
      assertProtocol(peer, 'nip17');
      await nostr.event(wrap, { relays, signal: AbortSignal.timeout(5000) });
    } catch {
      // Best effort. A missed pulse must never interrupt composing or sending a DM.
    }
  }, [user, me, blocked, settings.shareTyping, relaysFor, nostr, usesBasicSecurity, assertProtocol, keyring]);

  const sendCallSignal = useCallback(
    async (to: string, callId: string, type: CallSignalType, sdp = '', opts: { copySelf?: boolean; store?: boolean } = {}): Promise<boolean> => {
      if (!user || !me) return false;
      const signer = user.signer;
      if (!signer.nip44) return false;
      const rumor = createRumor({ pubkey: me, kind: CALL_SIGNAL_KIND, content: sdp, tags: callSignalTags(to, callId, type) });
      const recipients = opts.copySelf && to !== me ? [to, me] : [to];
      const results = await Promise.allSettled(
        recipients.map(async (recipient) => {
          const wrap = wrapSeal(await sealRumor(signer, rumor, recipient), recipient, EPHEMERAL_WRAP_KIND);
          // This device already knows what it sent.
          knownIds.current.add(wrap.id);
          const relays = await relaysFor(recipient);
          assertActiveSigner('nip17');
          const sends = [nostr.event(wrap, { relays, signal: AbortSignal.timeout(10_000) })];
          if (opts.store && recipient === to) {
            sends.push((async () => {
              const stored = wrapSeal(await sealRumor(signer, rumor, recipient), recipient);
              assertActiveSigner('nip17');
              void notifyPush(stored, relays);
              await nostr.event(stored, { relays, signal: AbortSignal.timeout(10_000) });
            })());
          }
          await Promise.any(sends);
        }),
      );
      return results[0].status === 'fulfilled';
    },
    [user, me, relaysFor, nostr, assertActiveSigner],
  );

  const sendRoomSignal = useCallback(async (to: string, callId: string, phase: RoomPhase, invite?: RoomInvite, video = false, group?: GroupCall): Promise<boolean> => {
    if (!me || !user?.signer.nip44 || !isDirectPeer(me, to, !!keyring[to]) || blockedRef.current.has(to)) return false;
    if (group ? !!invite : (phase === 'offer') !== !!invite) return false;
    const tags = roomCallTags(to, callId, invite, video, group);
    // Nothing of these stays in the two people's own chat: a group has its message, and a call that moves is already there.
    const passing = !!(group?.chat || group?.moves);
    const ttl = passing ? undefined : timersRef.current.get(to);
    const at = nowSeconds();
    if (phase === 'offer' && ttl) tags.push(['expiration', String(at + ttl)]);
    const rumor = createRumor({ pubkey: me, kind: ROOM_CALL_KIND, content: phase, tags, created_at: at });
    const parsed = parseRoomCall(rumor, me);
    if (!parsed) return false;
    // Said in the middle of a call, to the other person only.
    const within = phase === 'ringing' || phase === 'hold' || phase === 'resume';
    if (phase !== 'offer' && !within) void updateCallWake(me, to, callId, 'close');

    const publish = async (recipient: string) => {
      const discovering = relaysFor(recipient);
      const seal = await sealRumor(user.signer, rumor, recipient);
      assertActiveSigner('nip17');
      if (blockedRef.current.has(to) || !freshRoomCall(rumor, nowSeconds())) return false;
      const wake = group?.moves ? false : recipient === to ? phase === 'offer' || phase === 'end' : ['answer', 'decline', 'end'].includes(phase);
      const until = at + ROOM_RING_SECONDS;
      // Lets a locked app say who is calling (see lib/calls/ringTag.ts). Extension and remote signers can't make it.
      const ring = wake && secret ? [ringTag(callRingKey(secret, to), { phase, callId, video, from: me, group: group?.chat }, recipient, at, until)] : [];
      const stored = wake ? wrapSeal(seal, recipient, 1059, until, at, undefined, ring) : undefined;
      const inline = stored && fitsInlinePush(stored);
      const offer = recipient === to && phase === 'offer' ? 'offer' as const : undefined;
      const reply = offer && replyToken(replyKey(callId, group && to));
      if (stored && inline) void notifyPush(stored, [], { call: offer, reply });
      const relays = await discovering;
      assertActiveSigner('nip17');
      if (!relays.length || blockedRef.current.has(to) || !freshRoomCall(rumor, nowSeconds())) return false;
      const post = (wrap: NostrEvent) => {
        if (recipient === me) knownIds.current.add(wrap.id);
        return nostr.event(wrap, { relays, signal: AbortSignal.timeout(10_000) });
      };
      const live = post(wrapSeal(seal, recipient, EPHEMERAL_WRAP_KIND));
      if (!stored) { await live; return true; }
      // Pointer-only pushes need a readable relay copy before the device can fetch them.
      const wakeDelivery = post(stored).then(() => {
        if (!inline && freshRoomCall(rumor, nowSeconds())) void notifyPush(stored, relays, { call: offer, reply });
      });
      await Promise.any([live, wakeDelivery]);
      return true;
    };

    // Our other devices keep a record of a call for two, and stop ringing once a call is taken or refused here.
    if (!group?.moves && (passing ? phase === 'answer' || phase === 'decline' : !within && phase !== 'busy')) void publish(me).catch(() => undefined);
    const sent = await publish(to).catch(() => false);
    if (sent && !passing && parsed.kind === 'offer' && currentProtocol.current) {
      const history = roomCallHistory(parsed.offer, to, expirationOf(rumor));
      const message: ChatMessage = { ...history, protocol: 'nip17', conversationId: to };
      store.upsert([message], true);
      void saveCachedMessages(me, [{ eventId: 'local:' + history.id, message }]);
      void deliver(history, to);
    }
    return sent;
  }, [me, user, secret, keyring, relaysFor, assertActiveSigner, store, deliver, nostr]);

  /**
   * Slow mode: refuses a new message while the user has to wait. It looks at the chat as it was when
   * the person pressed Send, so files, their caption and several forwards go out together.
   */
  const assertPace = useCallback((conversationId: string) => {
    const wait = slowWait(conversationMap.get(conversationId), nowSeconds());
    if (wait > 0) throw new SlowModeError(wait);
  }, [conversationMap]);

  const sendChatText = useCallback(
    async (conversationId: string, content: string, emojiTags: string[][], opts?: SendOptions) => {
      const text = content.trim();
      if (!text) return;
      if (!opts?.noWait) assertPace(conversationId);
      const replyTag: ['e', string] | undefined = opts?.replyTo && ['e', opts.replyTo.id];
      if (usesBasicSecurity(conversationId)) {
        await sendLegacy(conversationId, text, replyTag ? [replyTag] : [], emojiTags);
        return;
      }
      const tags: string[][] = replyTag ? [replyTag] : [];
      if (replyTag && opts?.quote) tags.push(['quote', opts.quote]);
      if (opts?.subject) tags.push(['subject', opts.subject]);
      if (opts?.away) tags.push(['t', AWAY_TAG]);
      if (opts?.silent) tags.push(SILENT_TAG);
      tags.push(...topicTags(conversationId, opts?.topic));
      let id = '';
      const sent = await sendRumor(conversationId, DM_KIND.chat, text, [...tags, ...emojiTags], { onId: (made) => { id = made; } });
      if (sent || !opts?.nowOrNever) return;
      store.remove(id);
      if (me) void deleteCachedMessage(me, OUTBOX_PREFIX + id);
      throw new Error(t('Could not send'));
    },
    [me, store, usesBasicSecurity, sendLegacy, sendRumor, topicTags, assertPace],
  );

  const sendText = useCallback(
    (conversationId: string, content: string, opts?: SendOptions) => {
      const tags = content.includes(':') ? messageEmojiTags(content, [
        ...(opts?.emojis ?? []), ...readCustomEmoji(opts?.replyTo?.tags ?? []), ...pack,
      ]) : [];
      return sendChatText(conversationId, content, tags, opts);
    },
    [sendChatText, pack],
  );

  const sendBuzz = useCallback(
    async (conversationId: string) => {
      const now = Date.now();
      if (now - (lastBuzzAt.current.get(conversationId) ?? 0) < BUZZ_COOLDOWN_MS) return;
      const basic = usesBasicSecurity(conversationId);
      assertProtocol(conversationId, basic ? 'nip04' : 'nip17');
      assertPace(conversationId);
      lastBuzzAt.current.set(conversationId, now);
      triggerBuzz({ outgoing: true });
      if (basic) {
        await sendLegacy(conversationId, BUZZ_CONTENT, [['t', BUZZ_TAG]]);
        return;
      }
      await sendRumor(conversationId, DM_KIND.chat, BUZZ_CONTENT, [['t', BUZZ_TAG], ...topicTags(conversationId)]);
    },
    [triggerBuzz, usesBasicSecurity, sendLegacy, sendRumor, assertProtocol, assertPace, topicTags],
  );

  /** An effect also carries the buzz tag, so apps that don't know it still buzz. On a message it is a reply to it. */
  const sendEffect = useCallback(
    async (conversationId: string, effect: ChatEffect, opts?: { replyTo?: ChatMessage }) => {
      const now = Date.now();
      if (now - (lastEffectAt.current.get(conversationId) ?? 0) < BOMB_COOLDOWN_MS) return;
      // Receivers only play an effect with the sender's supporter award attached.
      const award = me ? currentBadge(me) : undefined;
      if (!award) throw new Error(t('Unlock effects first.'));
      const basic = usesBasicSecurity(conversationId);
      assertProtocol(conversationId, basic ? 'nip04' : 'nip17');
      assertPace(conversationId);
      lastEffectAt.current.set(conversationId, now);
      triggerEffect(effect, { outgoing: true, messageId: opts?.replyTo?.id });
      const replyTag: ['e', string][] = opts?.replyTo ? [['e', opts.replyTo.id]] : [];
      const tags = [...effectTags(effect, JSON.stringify(award)), ...replyTag];
      if (basic) {
        await sendLegacy(conversationId, effectContent(effect), tags);
        return;
      }
      await sendRumor(conversationId, DM_KIND.chat, effectContent(effect), [...tags, ...topicTags(conversationId)]);
    },
    [me, triggerEffect, usesBasicSecurity, sendLegacy, sendRumor, assertProtocol, assertPace, topicTags],
  );

  /**
   * Files being uploaded or waiting for another try, by their temporary message id. The
   * file itself is kept so a failed upload can be retried without picking it again.
   */
  const uploads = useRef(new Map<string, { file: File; conversationId: string; opts?: SendOptions; previewUrl: string; controller?: AbortController }>());

  const runUpload = useCallback(
    async (tempId: string) => {
      const upload = uploads.current.get(tempId);
      if (!upload || !user) return;
      const { conversationId, opts, previewUrl } = upload;
      const local = { localPreviewUrl: previewUrl, localPreviewType: upload.file.type };
      // Cancel ends it at once. A connection that stops moving ends on its own after a while.
      const controller = new AbortController();
      upload.controller = controller;
      // Offline: the file waits in the outbox, compressed and sent once the network returns.
      if (!navigator.onLine) {
        store.patch(tempId, { status: 'failed' });
        return;
      }
      store.patch(tempId, { status: 'sending' });
      try {
        // Photos are scaled and videos compressed, both without camera metadata (location), before
        // encryption. Kept for retries. A long video's compression doesn't count toward the timeout.
        let shown = -1;
        const file = await prepareUpload(upload.file, {
          // A video message is recorded small already.
          videos: compressVideos && !opts?.videoNote,
          signal: controller.signal,
          onProgress: (fraction) => {
            const percent = Math.floor(fraction * 100);
            if (percent === shown) return;
            shown = percent;
            store.patch(tempId, { compressing: fraction });
          },
        });
        if (shown >= 0) store.patch(tempId, { compressing: undefined });
        controller.signal.throwIfAborted();
        if (file.size > MAX_UPLOAD_BYTES) throw new Error(tf('{name} is over 100 MB.', { name: upload.file.name }));
        upload.file = file;
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(UPLOAD_TIMEOUT_MS)]);
        const encrypted = await encryptFile(file);
        signal.throwIfAborted();
        const servers = getEffectiveBlossomServers(config.blossomServerMetadata, config.useAppBlossomServers);
        const uploader = new BlossomUploader({ servers, signer: user.signer });
        assertProtocol(conversationId, 'nip17');
        const [[, url]] = await uploader.upload(encrypted.encrypted, { signal });
        signal.throwIfAborted();

        const tags: string[][] = [
          ['file-type', encrypted.mimeType],
          ['encryption-algorithm', 'aes-gcm'],
          ['decryption-key', encrypted.key],
          ['decryption-nonce', encrypted.nonce],
          ['x', encrypted.x],
          ['ox', encrypted.ox],
          ['size', String(encrypted.size)],
        ];
        if (encrypted.dim) tags.push(['dim', encrypted.dim]);
        // A document keeps its name, like other messengers; photos, videos and sound need none.
        if (!/^(image|video|audio)\//.test(encrypted.mimeType) && file.name) tags.push(['filename', file.name.slice(0, 200)]);
        tags.push(...fileTags(opts));
        if (opts?.replyTo) tags.push(['e', opts.replyTo.id, '', 'reply']);
        if (opts?.replyTo && opts.quote) tags.push(['quote', opts.quote]);
        if (opts?.subject) tags.push(['subject', opts.subject]);
        if (opts?.topic) tags.push([TOPIC_TAG, opts.topic]);
        assertProtocol(conversationId, 'nip17');
        uploads.current.delete(tempId);
        void dropPendingUpload(tempId);
        store.remove(tempId);
        if (opts?.viewOnce) {
          // Its sender can't open it again either.
          URL.revokeObjectURL(previewUrl);
          await sendRumor(conversationId, DM_KIND.file, url, tags);
        } else await sendRumor(conversationId, DM_KIND.file, url, tags, { local });
      } catch (error) {
        // Cancelled by the person: the bubble is already gone, and there is nothing to report.
        if (controller.signal.aborted) return;
        store.patch(tempId, { status: 'failed', compressing: undefined });
        throw error;
      }
    },
    [user, store, config.blossomServerMetadata, config.useAppBlossomServers, compressVideos, sendRumor, assertProtocol],
  );

  const sendFile = useCallback(
    async (conversationId: string, file: File, options?: SendOptions) => {
      if (!user || !me) throw new Error(t('You need to be logged in.'));
      // Decided now: another topic may be open once the upload ends.
      const opts: SendOptions = { ...options, topic: topicForSending(conversationId, options?.topic), viewOnce: options?.viewOnce && conversationId !== me };
      assertProtocol(conversationId, 'nip17');
      // A recording started in time is never thrown away.
      if (!options?.voice && !options?.videoNote) assertPace(conversationId);
      const tempId = `local-${crypto.randomUUID()}`;
      const previewUrl = URL.createObjectURL(file);
      uploads.current.set(tempId, { file, conversationId, opts, previewUrl });
      void keepPendingUpload({
        id: tempId, owner: me, conversationId, file, created: nowSeconds(), subject: opts.subject, topic: opts.topic, replyId: opts.replyTo?.id, quote: opts.replyTo ? opts.quote : undefined, album: opts.album,
        videoNote: opts.videoNote?.duration, viewOnce: opts.viewOnce, silent: opts.silent,
      });
      store.upsert(
        [
          {
            id: tempId,
            pubkey: me,
            created_at: nowSeconds(),
            kind: DM_KIND.file,
            tags: [
              ['file-type', file.type || 'application/octet-stream'],
              ['size', String(file.size)],
              ...fileTags(opts),
              ...topicTags(conversationId, opts.topic),
            ],
            content: '',
            protocol: 'nip17',
            conversationId,
            status: 'sending',
            localPreviewUrl: previewUrl,
            localPreviewType: file.type,
          },
        ],
        true,
      );
      await runUpload(tempId);
    },
    [user, me, store, runUpload, assertProtocol, assertPace, topicForSending, topicTags],
  );

  // Files that were still waiting when the app last closed come back as unsent messages,
  // and go out with the rest of the outbox.
  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    void loadPendingUploads(me).then((pending) => {
      if (cancelled) return;
      const restored: ChatMessage[] = [];
      for (const { id, file, conversationId, created, subject, topic, replyId, quote, album, videoNote, viewOnce, silent } of pending) {
        if (uploads.current.has(id)) continue;
        const previewUrl = URL.createObjectURL(file);
        const note = videoNote ? { duration: videoNote } : undefined;
        uploads.current.set(id, { file, conversationId, previewUrl, opts: { subject, topic, replyTo: replyId ? store.get(replyId) : undefined, quote, album, videoNote: note, viewOnce, silent } });
        restored.push({
          id, pubkey: me, created_at: created, kind: DM_KIND.file, content: '', protocol: 'nip17', conversationId, status: 'failed',
          tags: [['file-type', file.type || 'application/octet-stream'], ['size', String(file.size)], ...fileTags({ album, videoNote: note, viewOnce, silent }), ...(topic ? [[TOPIC_TAG, topic]] : [])],
          localPreviewUrl: previewUrl, localPreviewType: file.type,
        });
      }
      store.upsert(restored, true);
    });
    return () => { cancelled = true; };
  }, [me, store]);

  const toggleReaction = useCallback(
    async (target: ChatMessage, emoji: string, custom?: CustomEmoji) => {
      if (target.protocol !== 'nip17') throw new Error(t('Reactions require an Enhanced message.'));
      const tags = custom ? emojiTagsForText(emoji, [custom]) : [];
      const reaction = readReaction(emoji, tags);
      if (!reaction || (custom && !reaction.custom)) throw new Error(t('This emoji is unavailable.'));
      const groups = conversationMap.get(target.conversationId)?.reactions.get(target.id);
      const lock = voteLock(target.content, emoji, groups, target.pubkey === me, nowSeconds());
      if (lock) throw new Error(lock === 'ended' ? t('This poll has ended.') : lock === 'own' ? t("You can't answer your own quiz.") : t('A quiz takes one answer.'));
      const mine = groups?.find(group => group.key === reaction.key)?.mine;
      const ok = mine
        ? await sendRumor(target.conversationId, DM_KIND.deletion, '', [
            ['e', mine.id],
            ['k', String(DM_KIND.reaction)],
          ])
        : await sendRumor(target.conversationId, DM_KIND.reaction, emoji, [
            ['e', target.id],
            ['k', String(target.kind)],
            ...tags,
          ]);
      if (!ok) throw new Error(t('Reaction could not be delivered.'));
    },
    [conversationMap, sendRumor, me],
  );

  const changeList = useCallback(
    async (message: ChatMessage, changes: readonly ListChange[]) => {
      if (!message.list || message.protocol !== 'nip17' || !changes.length) return;
      // Always newer than what it answers, also when the other person's clock is ahead. It goes when the list goes.
      await sendRumor(message.conversationId, DM_KIND.read, '', listNoteTags(message.id, changes, expirationOf(message)),
        { createdAt: Math.max(nowSeconds(), message.created_at, message.list.at + 1), ttl: 0 });
    },
    [sendRumor],
  );

  const deleteMessage = useCallback(
    async (target: ChatMessage) => {
      const group = conversationMap.get(target.conversationId)?.group;
      const canModerate = !!group?.can.delete;
      if ((target.pubkey !== me && !canModerate) || target.protocol !== 'nip17') return;
      if (target.id.startsWith('local-')) {
        store.remove(target.id);
        return;
      }
      const ok = await sendRumor(target.conversationId, DM_KIND.deletion, '', [
        ['e', target.id],
        ['k', String(target.kind)],
      ]);
      if (!ok) throw new Error(t('Delete could not be delivered.'));
    },
    [me, conversationMap, store, sendRumor],
  );

  const editMessage = useCallback(
    async (target: ChatMessage, content: string, emojis: readonly CustomEmoji[] = []) => {
      const text = content.trim();
      if (!text || target.pubkey !== me || target.kind !== DM_KIND.chat || target.protocol !== 'nip17') return;
      const original = readCustomEmoji(target.tags);
      const emojiTags = messageEmojiTags(text, [...emojis, ...original, ...pack]);
      if (text === target.content && JSON.stringify(emojiTags) === JSON.stringify(messageEmojiTags(text, original))) return;
      const keep = target.tags.filter(([name]) => name !== 'p' && name !== 'emoji');
      await sendRumor(target.conversationId, DM_KIND.deletion, '', [
        ['e', target.id],
        ['k', String(target.kind)],
      ]);
      await sendRumor(target.conversationId, DM_KIND.chat, text, [...keep, ...emojiTags], { createdAt: target.created_at });
    },
    [me, sendRumor, pack],
  );

  /** Turn disappearing messages on or off for a chat (tells everyone in it). */
  const setDisappearing = useCallback(
    async (conversationId: string, seconds: number) => {
      const { content, tags } = timerMessage(seconds);
      // The setting itself never disappears, so the chat keeps showing what it is.
      await sendRumor(conversationId, DM_KIND.chat, content, tags, { ttl: 0 });
    },
    [sendRumor],
  );

  const forwardMessage = useCallback(
    async (message: ChatMessage, conversationId: string) => {
      if (isViewOnce(message)) throw new Error(t("This message can't be forwarded."));
      if (message.kind === DM_KIND.file) {
        assertPace(conversationId);
        // Same encrypted upload, same key: only a new message pointing at it is sent.
        const tags = message.tags.filter(([name]) => FORWARDED_FILE_TAGS.has(name));
        await sendRumor(conversationId, DM_KIND.file, message.content, [...tags, FORWARDED_TAG, ...topicTags(conversationId)]);
        return;
      }
      if (message.kind !== DM_KIND.chat && message.kind !== DM_KIND.legacy) throw new Error(t("This message can't be forwarded."));
      const emoji = messageEmojiTags(message.content, readCustomEmoji(message.tags));
      // The mark says only that the message was passed on, never from whom. An older-format chat
      // (NIP-04) shows its tags to relays, so it gets none.
      const basic = usesBasicSecurity(conversationId);
      // Nobody can tick a list in a Basic chat: it goes as plain lines.
      const list = basic ? parseSharedList(message.content) : undefined;
      await sendChatText(conversationId, list ? listPlainText(list) : message.content, basic ? emoji : [...emoji, FORWARDED_TAG]);
    },
    [sendRumor, sendChatText, usesBasicSecurity, topicTags, assertPace],
  );

  const retryMessage = useCallback(
    async (message: ChatMessage) => {
      if (message.pubkey !== me || message.status !== 'failed') return;
      // A photo, file or voice message whose upload failed: send the same file again.
      if (message.id.startsWith('local-')) {
        // A second failure shows on the bubble again; there is nothing more to report here.
        await runUpload(message.id).catch(() => undefined);
        return;
      }
      if (message.kind !== DM_KIND.call && (message.protocol === 'nip04') !== usesBasicSecurity(message.conversationId)) return;
      if (message.protocol === 'nip04') {
        const event = legacyEvents.current.get(message.id);
        if (event) await publishLegacy(event, message.conversationId);
        return;
      }
      const rumor: Rumor = {
        id: message.id,
        pubkey: message.pubkey,
        created_at: message.created_at,
        kind: message.kind,
        tags: message.tags,
        content: message.content,
      };
      if (message.via) await deliverGroup(rumor, message.conversationId);
      else await deliver(rumor, message.conversationId);
    },
    [me, usesBasicSecurity, publishLegacy, deliver, deliverGroup, runUpload],
  );

  // The outbox: texts and uploads that could not be sent go out by themselves when the
  // network returns, when the app starts or comes back to the screen, and every so often in
  // between, so nobody has to remember to press Retry. A message that keeps failing (a relay
  // that is down) waits longer each time; the network returning starts every wait over.
  const retryPlan = useRef(new Map<string, { tries: number; next: number }>());
  const sendWaiting = useEffectEvent((fresh: boolean) => {
    if (!me || !navigator.onLine || document.visibilityState === 'hidden') return;
    if (fresh) retryPlan.current.clear();
    for (const id of retryPlan.current.keys()) if (store.get(id)?.status !== 'failed') retryPlan.current.delete(id);
    const now = Date.now();
    for (const message of store.getSnapshot()) {
      if (message.pubkey !== me || message.status !== 'failed' || !resendsByItself(message)) continue;
      const plan = retryPlan.current.get(message.id) ?? { tries: 0, next: 0 };
      if (plan.next > now) continue;
      retryPlan.current.set(message.id, { tries: plan.tries + 1, next: now + Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** plan.tries) });
      void retryMessage(message).catch(() => undefined);
    }
  });
  useEffect(() => {
    const online = () => sendWaiting(true);
    const shown = () => sendWaiting(false);
    const timer = setInterval(shown, RETRY_TICK_MS);
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', shown);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', shown);
    };
  }, []);
  useEffect(() => {
    if (synced) sendWaiting(true);
  }, [synced]);

  // Replies typed into a notification: the service worker cannot send, so it leaves them here.
  // They go out like any typed message, so an offline one waits in the outbox above.
  const sendNotificationReplies = useEffectEvent(() => {
    if (!me || !synced) return;
    void takePendingReplies(me).then((replies) => {
      // Only into a chat that exists here: the room comes from a stored notification.
      for (const reply of replies) {
        const { chat, topic = GENERAL } = splitRoom(reply.room);
        if (conversationMap.has(chat)) void sendText(chat, reply.text, { topic }).catch((error: unknown) => {
          // Slow mode: it waits in the message box instead.
          const draft = conversationMap.get(chat)?.group?.topics.length ? topicRoom(chat, topic) : chat;
          if (error instanceof SlowModeError && !loadDraft(draft).trim()) saveDraft(draft, reply.text);
        });
      }
    }).catch(() => undefined);
  });
  useEffect(() => {
    window.addEventListener(PUSH_REPLY_EVENT, sendNotificationReplies);
    return () => window.removeEventListener(PUSH_REPLY_EVENT, sendNotificationReplies);
  }, []);
  useEffect(() => {
    if (synced) sendNotificationReplies();
  }, [synced, me]);

  const discardMessage = useCallback(
    (message: ChatMessage) => {
      // An upload can also be cancelled while it is still going.
      const upload = uploads.current.get(message.id);
      if (message.status !== 'failed' && !(upload && message.status === 'sending')) return;
      upload?.controller?.abort();
      uploads.current.delete(message.id);
      if (message.id.startsWith('local-')) void dropPendingUpload(message.id);
      if (message.localPreviewUrl) URL.revokeObjectURL(message.localPreviewUrl);
      store.remove(message.id);
      if (me) void deleteCachedMessage(me, OUTBOX_PREFIX + message.id);
    },
    [store, me],
  );

  /* ---------------------------------- groups --------------------------------- */

  const publishGroupState = useCallback(
    async (keys: GroupKeys, state: GroupState) => {
      if (!keys.identitySecret) throw new Error(t('Only admins can edit this group.'));
      const event = signGroupState(keys.identitySecret, state);
      await nostr.event(event, {
        relays: uniqueRelays([...keys.relays, ...DEFAULT_INBOX_RELAYS]),
        signal: AbortSignal.timeout(12_000),
      });
      applyGroupState(event, keys);
    },
    [nostr, applyGroupState],
  );

  /** Send a member (or ourselves, as a key backup) the keys for a group over NIP-17. */
  const sendGroupInvite = useCallback(
    (to: string, keys: GroupKeys, name: string, withAdminKey: boolean) => {
      const tags = inviteTags({
        groupId: keys.id,
        epochSecret: keys.epochs[keys.current].secret,
        identitySecret: withAdminKey ? keys.identitySecret : undefined,
        relays: keys.relays,
        name,
      });
      const content = to === me ? `🔑 Keys for the group "${name}"` : `📨 You're invited to "${name}" on nostr.buzz`;
      return sendRumor(to, DM_KIND.chat, content, tags);
    },
    [me, sendRumor],
  );

  /** Invites to many people, a few at a time: relays turn down a flood. */
  const sendGroupInvites = useCallback(async (members: string[], keys: GroupKeys, name: string) => {
    const limit = createLimiter(INVITES_AT_ONCE);
    await Promise.allSettled(members.map((member) => limit(() => sendGroupInvite(member, keys, name, false))));
  }, [sendGroupInvite]);

  /** Without `right`, only a full admin passes. `full`: they sign the group's state themselves. */
  const requireRight = useCallback(
    (groupId: string, right?: Right): { keys: GroupKeys; state: GroupState; full: boolean } => {
      const keys = keyring[groupId];
      const state = currentStates.get(groupId);
      if (!isActiveGroup(keys)) throw new Error(t('Only admins can edit this group.'));
      if (!state || state === 'removed') throw new Error(t('Group info is still loading.'));
      const full = !!me && !!keys.identitySecret && state.admins.includes(me);
      if (!full && !(me && right && state.roles?.[me]?.includes(right))) throw new Error(t("You can't do this in this group."));
      return { keys, state, full };
    },
    [me, keyring, currentStates],
  );

  /** Tells the group what an admin did. For one without the group key, this is what does it. */
  const sendGroupAction = useCallback(
    async (keys: GroupKeys, action: GroupAction) => {
      if (!me) throw new Error(t('You need to be logged in.'));
      const rumor = createRumor({ pubkey: me, kind: GROUP_ACTION_KIND, content: JSON.stringify(action), tags: [['p', keys.id], ['d', GROUP_ACTION_D]] });
      store.upsert([{ ...rumor, protocol: 'nip17', conversationId: keys.id, via: keys.current, status: 'sending' }], true);
      if (await deliverGroup(rumor, keys.id, keys)) return;
      store.remove(rumor.id);
      throw new Error(t('Could not reach the group.'));
    },
    [me, store, deliverGroup],
  );

  /** The change itself is made by then: a missing line in the log is no reason to report a failure. */
  const recordAction = useCallback((keys: GroupKeys, action: GroupAction) => {
    void sendGroupAction(keys, action).catch((error: unknown) => console.warn('Group log entry not sent', error));
  }, [sendGroupAction]);

  /** A change that an admin with just this right can make too. */
  const changeGroup = useCallback(
    async (groupId: string, right: Right, action: GroupAction) => {
      const { keys, state, full } = requireRight(groupId, right);
      if (!full) return sendGroupAction(keys, action);
      const updatedAt = Math.max(nowSeconds(), state.updatedAt + 1);
      await publishGroupState(keys, { ...applyAction(state, action, updatedAt), updatedAt });
      recordAction(keys, action);
    },
    [requireRight, publishGroupState, sendGroupAction, recordAction],
  );

  const setGroupRights = useCallback(
    async (groupId: string, pubkey: string, rights: Rights) => {
      const { keys, state } = requireRight(groupId);
      if (!state.members.includes(pubkey)) throw new Error(t('Not a member of this group.'));
      const updatedAt = Math.max(nowSeconds(), state.updatedAt + 1);
      const next = withRights(state, pubkey, rights, updatedAt);
      if (next.admins.length === 0) throw new Error(t('A group needs at least one admin.'));
      await publishGroupState(keys, { ...next, updatedAt });
      recordAction(keys, { do: 'role', who: [pubkey], rights });
      if (rights === 'all' && pubkey !== me) await sendGroupInvite(pubkey, keys, state.name, true);
    },
    [me, requireRight, publishGroupState, recordAction, sendGroupInvite],
  );

  /** Pin or unpin a message for everyone in the group. */
  const setGroupPinned = useCallback(
    (groupId: string, messageId: string, pin: boolean) => changeGroup(groupId, 'pin', { do: pin ? 'pin' : 'unpin', id: messageId }),
    [changeGroup],
  );

  const changeGroupTopics = useCallback(
    async (groupId: string, change: (topics: GroupTopic[]) => GroupTopic[]) => {
      const { state } = requireRight(groupId, 'info');
      await changeGroup(groupId, 'info', { do: 'topics', topics: change(state.topics ?? []).slice(0, MAX_TOPICS) });
    },
    [requireRight, changeGroup],
  );

  /** Stop (or allow) a member from sending messages. */
  const setGroupMuted = useCallback(
    async (groupId: string, pubkey: string, mute: boolean) => {
      const { state } = requireRight(groupId, 'mute');
      if (mute && isStaff(state, pubkey)) throw new Error(t('Remove admin rights first.'));
      await changeGroup(groupId, 'mute', { do: mute ? 'mute' : 'unmute', who: [pubkey] });
    },
    [requireRight, changeGroup],
  );

  const createGroup = useCallback(
    async (input: { name: string; members: string[]; about?: string; picture?: string; channel?: boolean }) => {
      if (!me) throw new Error(t('You need to be logged in.'));
      const identity = newKeypair();
      const epoch = newKeypair();
      const now = nowSeconds();
      const name = input.name.trim().slice(0, 80) || (input.channel ? 'New channel' : 'New group');
      const keys: GroupKeys = {
        id: identity.pubkey,
        identitySecret: identity.secret,
        current: epoch.pubkey,
        epochs: { [epoch.pubkey]: { secret: epoch.secret, since: now } },
        relays: uniqueRelays([...(inboxRelays ?? []), ...DEFAULT_INBOX_RELAYS]).slice(0, 4),
        name,
        joinedAt: now,
      };
      const members = [...new Set([me, ...input.members])];
      if (members.length > MAX_GROUP_MEMBERS) throw new Error(tf('A group can have up to {n} people.', { n: MAX_GROUP_MEMBERS }));
      setKeyring((current) => ({ ...current, [keys.id]: keys }));
      await publishGroupState(keys, {
        name,
        about: input.about,
        picture: input.picture,
        members,
        admins: [me],
        ...(input.channel && { channel: now }),
        epoch: epoch.pubkey,
        updatedAt: now,
      });
      await Promise.allSettled([
        sendGroupInvite(me, keys, name, true),
        sendGroupInvites(members.filter((p) => p !== me), keys, name),
      ]);
      return keys.id;
    },
    [me, inboxRelays, publishGroupState, sendGroupInvite, sendGroupInvites],
  );

  const updateGroup = useCallback(
    async (groupId: string, { channel: makeChannel, name: newName, ...patch }: { name?: string; about?: string; picture?: string; channel?: boolean; slow?: number }) => {
      const { keys, state } = requireRight(groupId, 'info');
      const name = newName?.trim().slice(0, 80) || state.name;
      const info: GroupAction = {
        do: 'info',
        ...(name !== state.name && { name }),
        ...('about' in patch && patch.about !== state.about && { about: patch.about ?? '' }),
        ...('picture' in patch && patch.picture !== state.picture && { picture: patch.picture ?? '' }),
        ...(patch.slow !== undefined && patch.slow !== (state.slow ?? 0) && { slow: patch.slow }),
      };
      const changed = Object.keys(info).length > 1;
      if (makeChannel === undefined || makeChannel === (state.channel !== undefined)) {
        if (changed) await changeGroup(groupId, 'info', info);
        return;
      }
      requireRight(groupId);
      const updatedAt = Math.max(nowSeconds(), state.updatedAt + 1);
      await publishGroupState(keys, { ...applyAction(state, info, updatedAt), channel: makeChannel ? updatedAt : undefined, updatedAt });
      if (changed) recordAction(keys, info);
      recordAction(keys, { do: 'channel', on: makeChannel });
    },
    [requireRight, changeGroup, publishGroupState, recordAction],
  );

  const addGroupMembers = useCallback(
    async (groupId: string, pubkeys: string[]) => {
      const { keys, state } = requireRight(groupId, 'add');
      const added = pubkeys.filter((p) => !state.members.includes(p));
      if (added.length === 0) return;
      if (state.members.length + added.length > MAX_GROUP_MEMBERS) throw new Error(tf('A group can have up to {n} people.', { n: MAX_GROUP_MEMBERS }));
      await changeGroup(groupId, 'add', { do: 'add', who: added });
      await sendGroupInvites(added, keys, state.name);
    },
    [requireRight, changeGroup, sendGroupInvites],
  );

  /**
   * Rotate the shared key: everyone still in the group gets the new one, so old invite
   * links (and `removed`, if given) can't read new messages.
   */
  const rotateGroup = useCallback(
    async (groupId: string, removed?: string) => {
      const { keys, state: before } = requireRight(groupId);
      if (removed === me) throw new Error(t('Use "Leave group" to leave.'));
      // Include people who joined by link but aren't in the saved member list yet.
      const known = [...new Set([...before.members, ...(groupContexts.get(groupId)?.view.members ?? [])])];
      const epoch = newKeypair();
      const now = Math.max(nowSeconds(), before.updatedAt + 1);
      const state = removed ? withRights(before, removed, [], now) : before;
      const epochs = Object.fromEntries(
        Object.entries(keys.epochs).map(([key, value]) => [key, value.retiredAt ? value : { ...value, retiredAt: now }]),
      );
      const nextKeys: GroupKeys = { ...keys, current: epoch.pubkey, epochs: { ...epochs, [epoch.pubkey]: { secret: epoch.secret, since: now } } };
      const nextState: GroupState = {
        ...state,
        members: known.filter((p) => p !== removed),
        epoch: epoch.pubkey,
        updatedAt: now,
      };
      // The new key goes out before anything is locked with it.
      const relays = uniqueRelays([...keys.relays, ...DEFAULT_INBOX_RELAYS]);
      for (const event of await signGroupKeys(keys.identitySecret ?? '', epoch.secret, nextState.members, now)) {
        await nostr.event(event, { relays, signal: AbortSignal.timeout(12_000) });
      }
      setKeyring((current) => ({ ...current, [groupId]: nextKeys }));
      try {
        await publishGroupState(nextKeys, nextState);
      } catch (error) {
        // Nobody else moved to the new key, so neither do we.
        setKeyring((current) => (current[groupId]?.current === epoch.pubkey ? { ...current, [groupId]: keys } : current));
        throw error;
      }
      recordAction(nextKeys, removed ? { do: 'remove', who: [removed] } : { do: 'link' });
      const others = nextState.members.filter((p) => p !== me);
      await Promise.allSettled([
        sendGroupInvite(me ?? '', nextKeys, nextState.name, true),
        // Versions of the app that don't look for the new key get it as a message, where that is not too many.
        others.length < INVITE_EACH ? sendGroupInvites(others, nextKeys, nextState.name) : undefined,
      ]);
    },
    [me, nostr, requireRight, groupContexts, publishGroupState, recordAction, sendGroupInvite, sendGroupInvites],
  );

  const removeGroupMember = useCallback((groupId: string, pubkey: string) => rotateGroup(groupId, pubkey), [rotateGroup]);

  /** Admins: make every existing invite link stop working. */
  const resetInviteLink = useCallback((groupId: string) => rotateGroup(groupId), [rotateGroup]);

  /** Any member can share a link to join the group (it carries the current group key). */
  const getInviteLink = useCallback(
    (groupId: string) => {
      const keys = keyring[groupId];
      if (!isActiveGroup(keys)) return undefined;
      const name = groupContexts.get(groupId)?.view.name ?? keys.name;
      return buildInviteLink(window.location.origin, { ...keys, name });
    },
    [keyring, groupContexts],
  );

  /** Join a group from an invite link and say hello so everyone sees the new member. */
  const joinGroup = useCallback(
    async (invite: GroupInvite) => {
      if (!me) throw new Error(t('You need to be logged in.'));
      const existing = keyring[invite.groupId];
      if (isActiveGroup(existing) && existing.epochs[invite.epochPubkey]) return invite.groupId;
      const keys = mergeInvite(keyring, invite)[invite.groupId];
      setKeyring((current) => mergeInvite(current, invite));
      const rumor = createRumor({
        pubkey: me,
        kind: DM_KIND.chat,
        content: GROUP_JOIN_CONTENT,
        tags: [
          ['p', invite.groupId],
          ['t', GROUP_JOIN_TAG],
        ],
      });
      store.upsert([{ ...rumor, protocol: 'nip17', conversationId: invite.groupId, via: keys.current, status: 'sending' }], true);
      await deliverGroup(rumor, invite.groupId, keys);
      return invite.groupId;
    },
    [me, keyring, store, deliverGroup],
  );

  // Full admins: write people who joined by link, and what admins without the key did, into the encrypted state.
  const acceptedJoins = useRef(new Set<string>());
  useEffect(() => {
    for (const [groupId, group] of groupContexts) {
      const state = currentStates.get(groupId);
      if (!group.view.isAdmin || !state || state === 'removed') continue;
      // The encrypted list has an end; people past that still count as joiners.
      const missing = group.view.members.filter((p) => !state.members.includes(p)).sort().slice(0, Math.max(0, MAX_GROUP_MEMBERS - state.members.length));
      if (missing.length === 0 && state === groupStates.get(groupId)) continue;
      const key = `${groupId}:${state.updatedAt}:${missing.join(',')}:${state.log?.done.join() ?? ''}`;
      if (acceptedJoins.current.has(key)) continue;
      acceptedJoins.current.add(key);
      void publishGroupState(group.keys, {
        ...state,
        members: [...state.members, ...missing],
        updatedAt: Math.max(nowSeconds(), state.updatedAt + 1),
      }).catch(() => acceptedJoins.current.delete(key));
    }
  }, [groupContexts, groupStates, currentStates, publishGroupState]);

  const leaveGroup = useCallback((groupId: string) => {
    setKeyring((current) =>
      current[groupId] ? { ...current, [groupId]: { ...current[groupId], leftAt: nowSeconds() } } : current,
    );
  }, []);

  /* ---------------------------------- prefs ---------------------------------- */

  /** Tell the other person in a one-to-one chat how far we have read. Not stored locally. */
  const sendReadReceipt = useCallback(
    async (peer: string, until: number): Promise<boolean> => {
      if (!user || !me || usesBasicSecurity(peer)) return false;
      const signer = user.signer;
      if (!signer.nip44) return false;
      try {
        const rumor = createRumor({
          pubkey: me,
          kind: DM_KIND.read,
          content: '',
          tags: [
            ['p', peer],
            ['until', String(until)],
            ['alt', 'Read receipt'],
          ],
        });
        const wrap = wrapSeal(await sealRumor(signer, rumor, peer), peer);
        knownIds.current.add(wrap.id);
        // A receipt is not news: it must not wake the other person's phone.
        await quietWraps([wrap.id]);
        const relays = await relaysFor(peer);
        assertProtocol(peer, 'nip17');
        await nostr.event(wrap, { relays, signal: AbortSignal.timeout(10_000) });
        return true;
      } catch {
        return false;
      }
    },
    [user, me, relaysFor, nostr, usesBasicSecurity, assertProtocol],
  );

  /* ------------------------------ live location ------------------------------ */

  const sendLivePlace = useCallback(async (share: LiveShare, at: LivePlace | undefined, keep: boolean): Promise<boolean> => {
    if (!user?.signer.nip44 || !me) return false;
    const signer = user.signer;
    const rumor = createRumor({ pubkey: me, kind: DM_KIND.read, ...liveNote(share.chat, share.id, share.until, at) });
    noteLive(rumor);
    if (!at) {
      liveShares.remove(me, share.id);
      // Kept, so the card stays ended when the app opens again.
      const note: ChatMessage = { ...rumor, protocol: 'nip17', conversationId: share.chat };
      store.upsert([note], true);
      void saveCachedMessages(me, [{ eventId: `local:${rumor.id}`, message: note }]);
    }
    if (share.until <= nowSeconds()) return true;
    const keys = keyring[share.chat];
    if (keys && !isActiveGroup(keys)) return false;
    const send = async (recipient: string, relays: string[]) => {
      const seal = await sealForDelivery(signer, rumor, recipient);
      // The same note twice: at once to whoever has the app open, and kept by relays for the others.
      const wraps = [wrapSeal(seal, recipient, EPHEMERAL_WRAP_KIND, share.until), ...(keep ? [wrapSeal(seal, recipient, 1059, share.until)] : [])];
      for (const wrap of wraps) knownIds.current.add(wrap.id);
      if (keep) await quietWraps([wraps[1].id]);
      assertActiveSigner('nip17');
      await Promise.all(wraps.map((wrap) => nostr.event(wrap, { relays, signal: AbortSignal.timeout(10_000) })));
    };
    // Stopping has to arrive: it is tried again. A missed place is followed by the next one.
    for (const wait of at ? [0] : [0, 5000, 60_000]) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      try {
        if (keys) {
          await send(keys.current, uniqueRelays([...keys.relays, ...DEFAULT_INBOX_RELAYS]).slice(0, 6));
          return true;
        }
        // This account's other devices learn that it ended.
        if (!at) void relaysFor(me).then((relays) => send(me, relays)).catch(() => undefined);
        await send(share.chat, await relaysFor(share.chat));
        return true;
      } catch (error) {
        console.debug('Live location not sent', error);
      }
    }
    return false;
  }, [user, me, store, keyring, nostr, relaysFor, assertActiveSigner]);

  const startLiveLocation = useCallback(async (conversationId: string, place: LatLon, seconds: number) => {
    if (!me) return;
    assertProtocol(conversationId, 'nip17');
    assertPace(conversationId);
    for (const share of liveShares.get(me)) if (share.chat === conversationId) void sendLivePlace(share, undefined, true);
    const now = nowSeconds();
    const until = now + Math.min(seconds, LIVE_SECONDS);
    await sendRumor(conversationId, DM_KIND.chat, locationLink(place), [liveTag(until), ...topicTags(conversationId)], {
      createdAt: now,
      onId: (id) => liveShares.add(me, { id, chat: conversationId, until }),
    });
  }, [me, sendLivePlace, sendRumor, assertProtocol, assertPace, topicTags]);

  /* -------------------------------- view once -------------------------------- */

  const openViewOnce = useCallback(async (message: ChatMessage): Promise<boolean> => {
    if (!user || !me || message.pubkey === me || collectOpened(store.getSnapshot()).get(message.id)?.includes(me)) return false;
    const signer = user.signer;
    const expiration = expirationOf(message);
    const rumor = createRumor({ pubkey: me, kind: DM_KIND.read, content: '', tags: openedNoteTags(message, expiration) });
    const note: ChatMessage = { ...rumor, protocol: 'nip17', conversationId: message.pubkey };
    store.upsert([note], true);
    // On the device before anything shows: closing the app now doesn't give a second look.
    await saveCachedMessages(me, [{ eventId: `local:${rumor.id}`, message: note }]);
    const send = async (recipient: string) => {
      for (const wait of [0, 5000, 60_000]) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        try {
          assertActiveSigner('nip17');
          const wrap = wrapSeal(await sealForDelivery(signer, rumor, recipient), recipient, 1059, expiration);
          knownIds.current.add(wrap.id);
          await quietWraps([wrap.id]);
          await nostr.event(wrap, { relays: await relaysFor(recipient), signal: AbortSignal.timeout(10_000) });
          return;
        } catch (error) {
          console.debug('Opened note not sent', error);
        }
      }
    };
    // The reader's other devices always learn it. The sender does like with read receipts.
    void send(me);
    if (settings.readReceipts && !conversationMap.get(message.conversationId)?.isRequest) void send(message.pubkey);
    return true;
  }, [user, me, store, nostr, relaysFor, assertActiveSigner, settings.readReceipts, conversationMap]);

  /** Deletes an upload of this account from its media servers (BUD-02). True when each one answered: it did, or has no such file of theirs. */
  const deleteUpload = useEffectEvent(async (hash: string): Promise<boolean> => {
    if (!user) return false;
    const servers = getEffectiveBlossomServers(config.blossomServerMetadata, config.useAppBlossomServers);
    const now = nowSeconds();
    const permit = await user.signer.signEvent({
      kind: 24242, content: 'Delete an opened view once file', created_at: now,
      tags: [['t', 'delete'], ['x', hash], ['expiration', String(now + 60)]],
    });
    const authorization = `Nostr ${btoa(JSON.stringify(permit))}`;
    const answers = await Promise.allSettled(servers.map((server) =>
      fetch(new URL(`/${hash}`, server), { method: 'DELETE', headers: { authorization }, signal: AbortSignal.timeout(15_000) })));
    return answers.every((answer) => answer.status === 'fulfilled' && answer.value.status < 500);
  });

  // An opened view once message: the reader's device forgets its file, and when everyone has opened it
  // the sender's app deletes the upload.
  const deletedUploads = useRef(new Set<string>());
  useEffect(() => {
    if (!me) return;
    const forget = (message: ChatMessage) => {
      const shell = withoutFile(message);
      store.patch(message.id, { content: shell.content, tags: shell.tags });
      if (message.envelopeId) void saveCachedMessages(me, [{ eventId: message.envelopeId, message: shell }]);
    };
    for (const [id, by] of opened) {
      const message = store.get(id);
      if (!message || !isViewOnce(message) || !holdsFile(message)) continue;
      if (message.pubkey !== me) {
        if (by.includes(me)) forget(message);
        continue;
      }
      if (message.status === 'sending' || message.status === 'failed' || deletedUploads.current.has(id)) continue;
      const group = groupContexts.get(message.conversationId);
      const readers = (group ? group.view.members : participantsFromConversationId(message.conversationId)).filter((pubkey) => pubkey !== me);
      const hash = message.tags.find(([name]) => name === 'x')?.[1];
      if (!readers.length || !readers.every((pubkey) => by.includes(pubkey)) || !hash || !/^[0-9a-f]{64}$/.test(hash)) continue;
      // Once per visit: a server that is down is asked again the next time the app opens.
      deletedUploads.current.add(id);
      void deleteUpload(hash).then((deleted) => { if (deleted) forget(message); }, () => undefined);
    }
  }, [opened, me, store, groupContexts]);

  // Send a receipt whenever the user has read newer messages in a chat with someone they know.
  const receiptsInFlight = useRef(new Map<string, number>());
  useEffect(() => {
    if (!me || !settings.readReceipts) return;
    const recent = nowSeconds() - RECEIPT_WINDOW;
    for (const conversation of conversations) {
      if (conversation.isGroup || conversation.isSelf || conversation.isRequest) continue;
      const readAt = (prefs.localRead ?? prefs.read)[conversation.id];
      if (!readAt) continue;
      const lastRead = conversation.messages.findLast(
        (message) => message.pubkey !== me && !isImported(message) && message.protocol === 'nip17' && covers(readAt, prefs.readIds?.[conversation.id], message.created_at, message.envelopeId ?? message.id),
      );
      if (!lastRead || lastRead.created_at < recent) continue;
      const already = Math.max(prefs.receipts?.[conversation.id] ?? 0, receiptsInFlight.current.get(conversation.id) ?? 0);
      if (lastRead.created_at <= already) continue;
      const until = lastRead.created_at;
      const id = conversation.id;
      receiptsInFlight.current.set(id, until);
      void sendReadReceipt(id, until).then((sent) => {
        if (sent) setPrefs((current) => ({ ...current, receipts: { ...current.receipts, [id]: until } }));
        else receiptsInFlight.current.delete(id);
      });
    }
  }, [me, conversations, prefs.localRead, prefs.read, prefs.readIds, prefs.receipts, settings.readReceipts, sendReadReceipt]);

  const reportMessagesRead = useDmReadSync(user, conversations, snapshot, prefs, (updates, baseline) => {
    for (const [id, until] of Object.entries(updates.read)) void closeNotifications(id, until, me, updates.readIds?.[id]);
    setPrefs(current => Object.entries(updates.read).reduce(
      (next, [id, until]) => advanceRead(next, id, until, updates.readIds?.[id]), { ...current, firstSeen: Math.min(current.firstSeen, baseline ?? current.firstSeen), localRead: current.localRead ?? current.read },
    ));
  });

  const markUnread = useCallback((conversationId: string) => {
    setPrefs((current) => (current.markedUnread?.includes(conversationId) ? current : { ...current, markedUnread: [...(current.markedUnread ?? []), conversationId] }));
  }, []);

  const markRead = useCallback((conversationId: string, topic?: string) => {
    // Reading a chat also takes off its "unread" mark.
    setPrefs((current) => (current.markedUnread?.includes(conversationId) ? { ...current, markedUnread: current.markedUnread.filter((id) => id !== conversationId) } : current));
    const conversation = conversationMap.get(conversationId);
    if (!conversation || !me) return;
    const { topicOf, topicUnread } = conversation;
    // The last unread topic: the whole group is read, which older versions of the app understand too.
    const only = topic !== undefined && topicOf && [...topicUnread ?? []].some(([id, { count }]) => id !== topic && count > 0) ? topic : undefined;
    const room = only === undefined ? conversationId : topicRoom(conversationId, only);
    // Imported messages are never unread, and the read position goes to other devices, which don't have them.
    const messages = conversation.messages.filter(message => !isImported(message) && (only === undefined || topicOf?.get(message.id) === only));
    const last = messages.findLast(message => message.pubkey !== me);
    if (!last) return;
    const now = nowSeconds();
    const until = Math.min(now, last.created_at);
    const ids = messages.filter(m => m.pubkey !== me && m.created_at === until)
      .map(m => m.envelopeId ?? m.id);
    const before = prefs.read[room] ?? 0;
    const boundary = prefs.readIds?.[room];
    const unread: string[] = [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (message.created_at < before) break;
      const envelope = readEnvelope(message, me, now);
      if (envelope && message.created_at <= until && !covers(before, boundary, message.created_at, envelope)) {
        unread.push(envelope);
      }
    }
    reportMessagesRead(room, until, ids, unread.reverse());
    void closeNotifications(room, until, me, ids);
    setPrefs(current => {
      const next = advanceRead(current, room, until, ids);
      const local = current.localRead ?? current.read;
      return (local[room] ?? 0) >= until ? next : { ...next, localRead: { ...local, [room]: until } };
    });
  }, [conversationMap, me, prefs.read, prefs.readIds, reportMessagesRead]);

  const deleteChat = useCallback((conversationId: string) => {
    const now = nowSeconds();
    void closeNotifications(conversationId);
    saveDraft(conversationId, '');
    for (const { id } of conversationMap.get(conversationId)?.group?.topics ?? []) saveDraft(topicRoom(conversationId, id), '');
    if (me) setSocialReplyDraft(me, conversationId, '');
    // No relay brings these back: they go for good, with their files.
    const brought = store.getSnapshot().filter((message) => message.conversationId === conversationId && isImported(message));
    if (me && brought.length) {
      store.removeAll(brought);
      void deleteCachedMessages(me, new Set(brought.map((message) => message.envelopeId ?? '')));
      void dropMovedFiles(brought.flatMap((message) => message.kind === DM_KIND.file ? [message.content] : []));
    }
    setPrefs((current) => ({
      ...advanceRead(current, conversationId, now),
      cleared: { ...current.cleared, [conversationId]: now },
      pinned: current.pinned.filter((id) => id !== conversationId),
    }));
  }, [me, conversationMap, store]);

  const toggleArchive = useCallback((conversationId: string) => {
    setPrefs((current) => {
      const archived = current.archived ?? [];
      return {
        ...current,
        archived: archived.includes(conversationId) ? archived.filter((id) => id !== conversationId) : [...archived, conversationId],
        // An archived chat is not pinned.
        pinned: current.pinned.filter((id) => id !== conversationId),
      };
    });
  }, []);

  const toggleStar = useCallback((message: ChatMessage) => {
    setPrefs((current) => {
      const starred = { ...current.starred };
      if (starred[message.id]) delete starred[message.id];
      else starred[message.id] = nowSeconds();
      return { ...current, starred };
    });
  }, []);

  /** Pins in a direct chat are the person's own: nothing is sent to the other side. */
  const toggleMessagePin = useCallback((message: ChatMessage) => {
    setPrefs((current) => {
      const pinnedMessages = { ...current.pinnedMessages };
      if (pinnedMessages[message.id]) delete pinnedMessages[message.id];
      else pinnedMessages[message.id] = nowSeconds();
      // The list stays small: the oldest pins go first.
      const kept = Object.entries(pinnedMessages).sort((a, b) => b[1] - a[1]).slice(0, MAX_PINNED_MESSAGES);
      return { ...current, pinnedMessages: Object.fromEntries(kept) };
    });
  }, []);

  const hideMessages = useCallback((messages: readonly ChatMessage[]) => {
    if (!messages.length) return;
    setPrefs((current) => {
      const now = nowSeconds();
      const hidden = { ...current.hidden };
      const starred = { ...current.starred };
      for (const message of messages) {
        hidden[message.id] = now;
        delete starred[message.id];
      }
      // The list stays small: the oldest marks go first (those messages are long out of sight).
      const kept = Object.entries(hidden).sort((a, b) => b[1] - a[1]).slice(0, MAX_HIDDEN);
      return { ...current, hidden: Object.fromEntries(kept), starred };
    });
  }, []);

  /** Mute for `seconds`; without a time, for good. */
  const muteChat = useCallback((conversationId: string, seconds?: number) => {
    setPrefs((current) => {
      const { [conversationId]: _old, ...mutedUntil } = current.mutedUntil ?? {};
      if (seconds !== undefined) mutedUntil[conversationId] = nowSeconds() + Math.max(1, Math.round(seconds));
      return { ...current, muted: [...current.muted.filter((id) => id !== conversationId), conversationId], mutedUntil };
    });
  }, []);

  const setChatAlerts = useCallback((conversationId: string, change: { tone?: ChatAlerts['tone']; mentions?: boolean }) => {
    setPrefs((current) => ({ ...current, alerts: withAlerts(current.alerts, conversationId, change) }));
  }, []);

  const toggleMute = useCallback((conversationId: string) => {
    setPrefs((current) => {
      const { [conversationId]: _old, ...mutedUntil } = current.mutedUntil ?? {};
      const muted = current.muted.filter((id) => id !== conversationId);
      return { ...current, muted: isMutedAt(current, conversationId, nowSeconds()) ? muted : [...muted, conversationId], mutedUntil };
    });
  }, []);

  // A timed mute ends by itself: when the nearest one runs out, it leaves the list (here, and
  // through settings sync on the other devices) and everything showing it draws again.
  const nextMuteEnd = useMemo(() => {
    const times = Object.values(prefs.mutedUntil ?? {});
    return times.length ? Math.min(...times) : undefined;
  }, [prefs.mutedUntil]);
  const [muteCheck, setMuteCheck] = useState(0);
  useEffect(() => {
    if (nextMuteEnd === undefined) return;
    // setTimeout holds no more than about 24 days: a later end is looked at again then.
    const wait = Math.min(Math.max(0, nextMuteEnd * 1000 - Date.now()) + 250, 2_000_000_000);
    const timer = setTimeout(() => {
      setPrefs((current) => endTimedMutes(current, nowSeconds()));
      setMuteCheck((count) => count + 1);
    }, wait);
    return () => clearTimeout(timer);
  }, [nextMuteEnd, muteCheck]);

  const saveFolder = useCallback((folder: ChatFolder) => {
    setPrefs((current) => ({ ...current, folders: withFolder(current.folders ?? [], folder) }));
  }, []);

  const deleteFolder = useCallback((id: string) => {
    setPrefs((current) => ({ ...current, folders: (current.folders ?? []).filter((folder) => folder.id !== id) }));
  }, []);

  const togglePin = useCallback((conversationId: string) => {
    setPrefs((current) => ({
      ...current,
      pinned: current.pinned.includes(conversationId)
        ? current.pinned.filter((id) => id !== conversationId)
        : [conversationId, ...current.pinned],
    }));
  }, []);

  const syncedPrefs = useMemo<SyncedChatPrefs>(() => ({
    muted: prefs.muted,
    mutedUntil: prefs.mutedUntil ?? {},
    pinned: prefs.pinned,
    archived: prefs.archived ?? [],
    starred: prefs.starred ?? {},
    pinnedMessages: prefs.pinnedMessages ?? {},
    folders: prefs.folders ?? [],
    invite: prefs.invite ?? '',
    alerts: prefs.alerts ?? {},
  }), [prefs.alerts, prefs.muted, prefs.mutedUntil, prefs.pinned, prefs.archived, prefs.starred, prefs.pinnedMessages, prefs.folders, prefs.invite]);

  const applySyncedPrefs = useCallback((next: Partial<SyncedChatPrefs>) => {
    setPrefs((current) => ({ ...current, ...next }));
  }, []);

  const clearLocalCache = useCallback(async () => {
    if (!me) return;
    await clearCachedMessages(me);
    window.location.reload();
  }, [me]);

  const changeInviteCode = useCallback(() => setPrefs((current) => ({ ...current, invite: newInviteCode() })), []);
  const answerInvite = useCallback(async (inviter: string, code?: string) => {
    await sendRumor(inviter, DM_KIND.chat, INVITE_ANSWER, inviteAnswerTags(code));
  }, [sendRumor]);
  const sendRecoveryNote = useCallback(async (to: string, note: RecoveryNote) => {
    await sendRumor(to, DM_KIND.chat, RECOVERY_CONTENT[note], recoveryNoteTags(note));
  }, [sendRumor]);

  const backUpChats = useCallback(async () => {
    if (!me || !user) throw new Error(t('You need to be logged in.'));
    if (!user.signer.nip44) throw new Error(t('Your signer can’t encrypt this.'));
    const { collectBackup, sealBackup } = await import('@/lib/dm/backup');
    const backup = collectBackup(await loadCachedMessages(me), keyring, prefs);
    if (!backup.messages.length) throw new Error(t('No messages to back up yet.'));
    return sealBackup(backup, me, user.signer.nip44);
  }, [me, user, keyring, prefs]);

  const restoreChats = useCallback(async (file: Blob) => {
    if (!me || !user) throw new Error(t('You need to be logged in.'));
    if (!user.signer.nip44) throw new Error(t('Your signer can’t encrypt this.'));
    const { mergeGroups, mergeMarks, newMessages, openBackup } = await import('@/lib/dm/backup');
    const backup = await openBackup(file, me, user.signer.nip44);
    const added = newMessages(store.getSnapshot(), prefs, backup.messages);
    await saveCachedMessages(me, backup.messages);
    // Saving gives no word when the device is full: look before saying it worked.
    const saved = new Set((await loadCachedMessages(me)).map((record) => record.eventId));
    if (!backup.messages.every(({ eventId }) => saved.has(eventId))) throw new Error(t('Not enough space on this device.'));
    for (const { eventId } of backup.messages) knownIds.current.add(eventId);
    setKeyring((current) => mergeGroups(current, backup.groups));
    setPrefs((current) => Object.entries(backup.marks.read).reduce((next, [id, until]) => advanceRead(next, id, until), mergeMarks(current, backup)));
    store.upsert(backup.messages.map(({ eventId, message }) => ({ ...message, envelopeId: eventId })), true);
    return added;
  }, [me, user, prefs, store]);

  const bringMessages = useCallback(async (messages: ChatMessage[]) => {
    if (!me) throw new Error(t('You need to be logged in.'));
    const entries = messages.map((message) => ({ eventId: message.envelopeId!, message }));
    for (let at = 0; at < entries.length; at += 2000) await saveCachedMessages(me, entries.slice(at, at + 2000));
    // Saving gives no word when the device is full: look before saying it worked.
    const saved = new Set((await loadCachedMessages(me)).map((record) => record.eventId));
    if (!entries.every(({ eventId }) => saved.has(eventId))) {
      await deleteCachedMessages(me, new Set(entries.flatMap(({ eventId, message }) => store.get(message.id) ? [] : [eventId])));
      throw new Error(t('Not enough space on this device.'));
    }
    store.upsert(messages, true);
  }, [me, store]);
  const getMessage = useCallback((id: string) => store.get(id), [store]);

  /* --------------------------------- context --------------------------------- */

  const getConversation = useCallback(
    (id: string) => conversationMap.get(id) ?? emptyConversation(id, me ?? ''),
    [conversationMap, me],
  );

  /** What a chat adds to the unread badge. One for mentions only adds just those. */
  const badgeOf = useCallback(({ id, unreadCount, unreadMentions }: Conversation) => prefs.muted.includes(id) ? 0
    : (prefs.alerts?.[id]?.mentions ? unreadMentions : unreadCount) || (prefs.markedUnread?.includes(id) ? 1 : 0), [prefs.muted, prefs.alerts, prefs.markedUnread]);

  const { totalUnread, requestCount, archivedCount } = useMemo(() => {
    let totalUnread = 0;
    let requestCount = 0;
    let archivedCount = 0;
    const archived = new Set(prefs.archived ?? []);
    for (const conversation of conversations) {
      // Archived chats are out of sight: they don't add to the badge.
      if (archived.has(conversation.id)) archivedCount++;
      else if (conversation.isRequest) requestCount++;
      else totalUnread += badgeOf(conversation);
    }
    return { totalUnread, requestCount, archivedCount };
  }, [conversations, prefs.archived, badgeOf]);

  /* ------------------------------- locked chats ------------------------------ */

  const shownConversations = useMemo(
    () => (lockedIds.size && !lockOpen ? conversations.filter(({ id }) => !lockedIds.has(id)) : conversations),
    [conversations, lockedIds, lockOpen],
  );
  const lockedChats = useMemo(() => {
    let count = 0;
    let unread = 0;
    if (lockedIds.size) for (const conversation of conversations) {
      if (!lockedIds.has(conversation.id)) continue;
      count++;
      unread += badgeOf(conversation);
    }
    return { count, unread };
  }, [conversations, lockedIds, badgeOf]);

  /** Starred messages that still exist (not deleted, blocked or cleared) and aren't in a hidden chat, most recently starred first. */
  const starred = useMemo(() => {
    const marks = prefs.starred ?? {};
    if (Object.keys(marks).length === 0) return [];
    const hits: { conversation: Conversation; message: ChatMessage }[] = [];
    for (const conversation of shownConversations) {
      for (const message of conversation.messages) if (marks[message.id]) hits.push({ conversation, message });
    }
    return hits.sort((a, b) => (marks[b.message.id] ?? 0) - (marks[a.message.id] ?? 0));
  }, [shownConversations, prefs.starred]);

  const pushRelays = useMemo(() => readRelaysKey.split('|').filter(Boolean), [readRelaysKey]);
  const blockedList = useMemo(() => [...blocked], [blocked]);
  usePushSync({
    me,
    conversations,
    follows: followSet,
    muted: prefs.muted,
    mutedUntil: prefs.mutedUntil,
    alerts: prefs.alerts,
    groups: groupContexts,
    relays: pushRelays,
    read: prefs.read,
    readIds: prefs.readIds,
    blocked: blockedList,
    inviteCode: prefs.invite,
    locked: lockedIds,
    ready: status === 'ready' && follows.isSuccess,
    totalUnread,
  });

  // A message supersedes earlier pulses even when decryptions finish out of order.
  /** Who is typing in each chat. A pulse older than that person's newest message there is over. */
  const typingIn = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [chat, entry] of Object.entries(typing)) {
      const last = conversationMap.get(chat)?.messages.findLast((message) => message.pubkey === entry.who);
      if (entry.at > (last?.created_at ?? 0)) out[chat] = entry.who;
    }
    return out;
  }, [typing, conversationMap]);

  const value = useMemo<DMContextValue>(() => {
    return {
      enabled: !!me,
      status,
      synced,
      canEncrypt: !!user?.signer.nip44,
      canSendBasic: !!user?.signer.nip04?.encrypt,
      getChatSecurityMode,
      setChatSecurityMode,
      usesBasicSecurity,
      conversations: shownConversations,
      allConversations: conversations,
      isChatLocked: (id) => lockedIds.has(id),
      isChatHidden: (id) => !lockOpen && lockedIds.has(id),
      lockedChats,
      totalUnread,
      requestCount,
      archivedCount,
      starred,
      getConversation,
      activeConversationId,
      setActiveConversationId,
      typingIn,
      sendTyping,
      sendText,
      sendBuzz,
      sendEffect,
      sendFile,
      toggleReaction,
      changeList,
      deleteMessage,
      editMessage,
      forwardMessage,
      startLiveLocation,
      sendLivePlace,
      openViewOnce,
      retryMessage,
      discardMessage,
      markRead,
      markUnread,
      isMarkedUnread: (id) => !!prefs.markedUnread?.includes(id),
      deleteChat,
      setDisappearing,
      isMuted: (id) => isMutedAt(prefs, id, nowSeconds()),
      mutedUntil: (id) => (isMutedAt(prefs, id, nowSeconds()) ? prefs.mutedUntil?.[id] : undefined),
      muteChat,
      toggleMute,
      chatAlerts: (id) => prefs.alerts?.[id] ?? {},
      setChatAlerts,
      isPinned: (id) => prefs.pinned.includes(id),
      togglePin,
      folders: syncedPrefs.folders,
      saveFolder,
      deleteFolder,
      isArchived: (id) => !!prefs.archived?.includes(id),
      toggleArchive,
      isStarred: (id) => !!prefs.starred?.[id],
      toggleStar,
      pinnedMessageAt: (id) => prefs.pinnedMessages?.[id],
      toggleMessagePin,
      hideMessages,
      syncedPrefs,
      applySyncedPrefs,
      inviteCode: prefs.invite ?? '',
      changeInviteCode,
      answerInvite,
      sendRecoveryNote,
      backUpChats,
      restoreChats,
      bringMessages,
      getMessage,
      clearLocalCache,
      createGroup,
      updateGroup,
      changeGroupTopics,
      addGroupMembers,
      removeGroupMember,
      leaveGroup,
      setGroupRights,
      setGroupMuted,
      getInviteLink,
      resetInviteLink,
      joinGroup,
      setGroupPinned,
      sendCallSignal,
      sendRoomSignal,
    };
  }, [
    me,
    user,
    setActiveConversationId,
    status,
    synced,
    getChatSecurityMode,
    setChatSecurityMode,
    usesBasicSecurity,
    conversations,
    shownConversations,
    lockedIds,
    lockOpen,
    lockedChats,
    totalUnread,
    requestCount,
    archivedCount,
    starred,
    prefs,
    getConversation,
    activeConversationId,
    typingIn,
    sendTyping,
    startLiveLocation,
    sendLivePlace,
    sendText,
    sendBuzz,
    sendEffect,
    sendFile,
    toggleReaction,
    changeList,
    deleteMessage,
    editMessage,
    forwardMessage,
    openViewOnce,
    retryMessage,
    discardMessage,
    markRead,
    markUnread,
    deleteChat,
    setDisappearing,
    muteChat,
    toggleMute,
    setChatAlerts,
    togglePin,
    saveFolder,
    deleteFolder,
    toggleArchive,
    toggleStar,
    toggleMessagePin,
    hideMessages,
    syncedPrefs,
    applySyncedPrefs,
    changeInviteCode,
    answerInvite,
    sendRecoveryNote,
    backUpChats,
    restoreChats,
    bringMessages,
    getMessage,
    clearLocalCache,
    createGroup,
    updateGroup,
    changeGroupTopics,
    addGroupMembers,
    removeGroupMember,
    leaveGroup,
    setGroupRights,
    setGroupMuted,
    getInviteLink,
    resetInviteLink,
    joinGroup,
    setGroupPinned,
    sendCallSignal,
    sendRoomSignal,
  ]);

  return <DMContext.Provider value={value}>{children}</DMContext.Provider>;
}
