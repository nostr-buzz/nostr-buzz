import type { ChatAlerts } from '@/lib/dm/chatAlerts';
import type { LatLon } from '@/lib/geohash';
import type { LivePlace, LiveShare } from '@/lib/dm/liveLocation';
import type { ListChange } from '@/lib/dm/sharedList';
import type { RecoveryNote } from '@/lib/dm/recoveryNote';
import { createContext } from 'react';

import type { GroupCall } from '@/lib/calls/protocol';
import type { RoomInvite, RoomPhase } from '@/lib/calls/roomKeys';
import type { CallSignalType } from '@/lib/calls/protocol';
import type { CustomEmoji } from '@/lib/customEmoji';
import type { ChatEffect } from '@/lib/dm/conversation';
import type { ChatFolder } from '@/lib/dm/folders';
import type { ChatMessage, ChatSecurityMode, Conversation } from '@/lib/dm/types';
import type { GroupInvite } from '@/lib/groups/groups';
import type { Rights } from '@/lib/groups/roles';
import type { GroupTopic } from '@/lib/groups/topics';
import type { SyncedChatPrefs } from '@/lib/settingsSync';

export type DMStatus = 'idle' | 'loading' | 'ready';

export interface SendOptions {
  replyTo?: ChatMessage;
  /** The part of the replied message this reply quotes (`quote` tag). Left out in NIP-04 chats, whose tags are public. */
  quote?: string;
  emojis?: readonly CustomEmoji[];
  /** NIP-17 `subject` (group name) to attach to this message. */
  subject?: string;
  /** The group topic it goes to (empty for General). Left out: the one open on screen. */
  topic?: string;
  /** A voice message's shape and length, sent with it so players can draw it before downloading. */
  voice?: { waveform: string; duration: number };
  /** A round video message (`video-note` tag) and its length; it is sent as recorded, not compressed again. */
  videoNote?: { duration: number };
  /** Photos sent together share this id (an `album` tag), so the chat shows them as one grid. */
  album?: string;
  /** A photo, video or voice message each receiver can open one time. */
  viewOnce?: boolean;
  /** It arrives without a sound. */
  silent?: boolean;
  /** Sent by itself while the user is away (lib/dm/away.ts). */
  away?: boolean;
  /** Of use only now: if it cannot be delivered it is taken back, not kept to send later, and the promise rejects. */
  nowOrNever?: boolean;
  /** Goes out in slow mode too: a payment's receipt, or another part of what was just sent. */
  noWait?: boolean;
}

export interface DMContextValue {
  /** True once a user is logged in. */
  enabled: boolean;
  status: DMStatus;
  /** The first pass over the relays has finished. Until then an empty chat may only be unloaded. */
  synced: boolean;
  /** False when the signer can't do NIP-44 (sending / reading NIP-17 is impossible). */
  canEncrypt: boolean;
  canSendBasic: boolean;
  getChatSecurityMode(conversationId: string): ChatSecurityMode;
  setChatSecurityMode(conversationId: string, mode: ChatSecurityMode): void;
  usesBasicSecurity(conversationId: string): boolean;
  /** Conversations sorted pinned-first, then by last activity. Without the locked ones, until they are opened. */
  conversations: Conversation[];
  /** Every conversation, locked ones too: only for work that shows none of them. */
  allConversations: Conversation[];
  /** Chosen to be locked on this device, open now or not. */
  isChatLocked(conversationId: string): boolean;
  /** Locked, and not opened yet: nothing of it may show. */
  isChatHidden(conversationId: string): boolean;
  /** How many locked chats there are, and their unread messages. */
  lockedChats: { count: number; unread: number };
  /** Unread messages across non-request, non-muted chats. */
  totalUnread: number;
  /** Number of conversations in the Requests tab. */
  requestCount: number;
  /** Number of archived conversations. */
  archivedCount: number;
  /** Starred messages, most recently starred first. */
  starred: { conversation: Conversation; message: ChatMessage }[];
  /** Look up a conversation (returns an empty one for new chats). */
  getConversation(id: string): Conversation;

  activeConversationId?: string;
  /** `topic`: the group topic on screen. What is sent from this chat goes there. */
  setActiveConversationId(id: string | undefined, topic?: string): void;

  /** Chat id -> the person typing there right now. */
  typingIn: Readonly<Record<string, string>>;
  sendTyping(peer: string): Promise<void>;
  sendText(conversationId: string, content: string, opts?: SendOptions): Promise<void>;
  /** Starts sharing where this device is, for `seconds`. One at a time in a chat. */
  startLiveLocation(conversationId: string, place: LatLon, seconds: number): Promise<void>;
  /** Sends the place of a live location (`keep`: relays hold it for later), or ends it without one. True when it went out. */
  sendLivePlace(share: LiveShare, at: LivePlace | undefined, keep: boolean): Promise<boolean>;
  sendBuzz(conversationId: string): Promise<void>;
  /**
   * A buzz with a show on the other side (a bomb, fireworks, hearts or rain). One per chat every 20 seconds.
   * Sent as a reply, it comes out of that message on both screens.
   */
  sendEffect(conversationId: string, effect: ChatEffect, opts?: { replyTo?: ChatMessage }): Promise<void>;
  sendFile(conversationId: string, file: File, opts?: SendOptions): Promise<void>;
  toggleReaction(target: ChatMessage, emoji: string, custom?: CustomEmoji): Promise<void>;
  /** Ticks, adds or takes off items of a shared list, for everyone in the chat. */
  changeList(message: ChatMessage, changes: readonly ListChange[]): Promise<void>;
  deleteMessage(target: ChatMessage): Promise<void>;
  editMessage(target: ChatMessage, content: string, emojis?: readonly CustomEmoji[]): Promise<void>;
  /** Send a copy of a text or file message to another chat (files are not uploaded again). */
  forwardMessage(message: ChatMessage, conversationId: string): Promise<void>;
  /** Marks a view once message as opened, on every device of this account. False when it was opened before. */
  openViewOnce(message: ChatMessage): Promise<boolean>;
  retryMessage(message: ChatMessage): Promise<void>;
  /** Drop a failed local message (e.g. an upload that never finished). */
  discardMessage(message: ChatMessage): void;

  /** With `topic`, only that topic of the group. */
  markRead(conversationId: string, topic?: string): void;
  /** Marks a chat as unread by hand, on this device, until it is next opened. */
  markUnread(conversationId: string): void;
  isMarkedUnread(conversationId: string): boolean;
  /** Remove a chat and its history from this device. New messages bring it back. */
  deleteChat(conversationId: string): void;
  /** Set the chat's disappearing messages timer in seconds (0 = off). Everyone in the chat sees it. */
  setDisappearing(conversationId: string, seconds: number): Promise<void>;
  /** Muted right now: a timed mute that has run out no longer counts. */
  isMuted(conversationId: string): boolean;
  /** Unix seconds a timed mute ends by itself; `undefined` when not muted, or muted for good. */
  mutedUntil(conversationId: string): number | undefined;
  /** Mute for that many seconds; without a time, for good. */
  muteChat(conversationId: string, seconds?: number): void;
  /** Unmute a muted chat; mute any other for good. */
  toggleMute(conversationId: string): void;
  /** How a chat alerts where it differs from the settings. */
  chatAlerts(conversationId: string): ChatAlerts;
  setChatAlerts(conversationId: string, change: { tone?: ChatAlerts['tone']; mentions?: boolean }): void;
  isPinned(conversationId: string): boolean;
  togglePin(conversationId: string): void;
  /** The user's own chat folders, in order. */
  folders: ChatFolder[];
  /** Add a folder, or change the one with this id. */
  saveFolder(folder: ChatFolder): void;
  /** Remove a folder. Its chats stay. */
  deleteFolder(id: string): void;
  isArchived(conversationId: string): boolean;
  toggleArchive(conversationId: string): void;
  isStarred(messageId: string): boolean;
  toggleStar(message: ChatMessage): void;
  /** When a message was pinned in a direct chat (unix seconds), if it is. Group pins live in the group. */
  pinnedMessageAt(messageId: string): number | undefined;
  toggleMessagePin(message: ChatMessage): void;
  /** "Delete for me": hides the messages on this device only. Nobody else is told. */
  hideMessages(messages: readonly ChatMessage[]): void;
  /** Muted, pinned, archived and starred chats: the part kept in step across devices. */
  syncedPrefs: SyncedChatPrefs;
  /** Takes those from another device (Settings sync). */
  applySyncedPrefs(prefs: Partial<SyncedChatPrefs>): void;
  /** The code in this person's invite links; empty until they first open them. */
  inviteCode: string;
  /** Makes a new one. Answers to older links are message requests from then on. */
  changeInviteCode(): void;
  /** Tells whoever sent an invite link that it was accepted. */
  answerInvite(inviter: string, code?: string): Promise<void>;
  /** Tells a friend they were chosen for recovery, or an account that a friend helped with it. */
  sendRecoveryNote(to: string, note: RecoveryNote): Promise<void>;
  /** Every chat on this device in one file that only this account can open (see lib/dm/backup.ts). */
  backUpChats(): Promise<Blob>;
  /** Puts the chats of such a file back, beside those here. Resolves to how many messages were new. */
  restoreChats(file: Blob): Promise<number>;
  /** Adds messages brought from another app, on this device only (see lib/move). */
  bringMessages(messages: ChatMessage[]): Promise<void>;
  getMessage(id: string): ChatMessage | undefined;
  /** Forget decrypted messages cached on this device and reload them from relays. */
  clearLocalCache(): Promise<void>;

  /** Create a group with its own npub (`channel`: only admins post). Resolves to the group's pubkey. */
  createGroup(input: { name: string; members: string[]; about?: string; picture?: string; channel?: boolean }): Promise<string>;
  /** Admins only: change the group's name, description or photo, make it a channel (only admins post), or set slow mode (seconds, 0 = off). */
  updateGroup(groupId: string, patch: { name?: string; about?: string; picture?: string; channel?: boolean; slow?: number }): Promise<void>;
  /** Admins only: add, change or remove topics. Messages of a removed topic show in General. */
  changeGroupTopics(groupId: string, change: (topics: GroupTopic[]) => GroupTopic[]): Promise<void>;
  /** Admins only. */
  addGroupMembers(groupId: string, pubkeys: string[]): Promise<void>;
  /** Admins only. Rotates the group key so the removed member can't read new messages. */
  removeGroupMember(groupId: string, pubkey: string): Promise<void>;
  /** Stop showing / receiving a group on this account. */
  leaveGroup(groupId: string): void;
  /** Full admins only: 'all' makes a full admin (sends them the group key), a list gives just those rights, an empty one takes them away. */
  setGroupRights(groupId: string, pubkey: string, rights: Rights): Promise<void>;
  /** Admins only: stop or allow a member to send messages. */
  setGroupMuted(groupId: string, pubkey: string, muted: boolean): Promise<void>;
  /** Any member: a link that lets someone join the group. */
  getInviteLink(groupId: string): string | undefined;
  /** Admins only: make all existing invite links stop working (rotates the group key). */
  resetInviteLink(groupId: string): Promise<void>;
  /** Join a group from an invite link. Resolves to the group id. */
  joinGroup(invite: GroupInvite): Promise<string>;
  /**
   * Respond to an incoming legacy SDP call. `copySelf` also tells the user's other devices;
   * `store` adds a stored copy that reaches a closed app through push.
   */
  sendCallSignal(to: string, callId: string, type: CallSignalType, sdp?: string, opts?: { copySelf?: boolean; store?: boolean }): Promise<boolean>;
  /** `group` makes it about a group call; its offer needs no invite. */
  sendRoomSignal(to: string, callId: string, phase: RoomPhase, invite?: RoomInvite, video?: boolean, group?: GroupCall): Promise<boolean>;
  /** Admins only: pin or unpin a message for everyone. */
  setGroupPinned(groupId: string, messageId: string, pinned: boolean): Promise<void>;
}

export const DMContext = createContext<DMContextValue | undefined>(undefined);
