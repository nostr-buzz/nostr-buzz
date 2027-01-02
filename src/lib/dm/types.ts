import type { CustomEmoji } from '@/lib/customEmoji';
import type { SharedList } from '@/lib/dm/sharedList';
import type { GroupView } from '@/lib/groups/groups';
import type { LogEntry } from '@/lib/groups/roles';

/** Which DM scheme a message arrived through. */
export type DMProtocol = 'nip17' | 'nip04';
export type ChatSecurityMode = 'automatic' | 'enhanced' | 'basic';

/** An unsigned Nostr event (a NIP-59 "rumor"). */
export interface Rumor {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
}

/** Local-only delivery state for messages sent from this device. */
export type DeliveryStatus = 'sending' | 'sent' | 'failed';

/** A decrypted message (or reaction / deletion) that belongs to a conversation. */
export interface ChatMessage extends Rumor {
  protocol: DMProtocol;
  /** Transport event delivered to this recipient, including before a worker can decrypt it. */
  envelopeId?: string;
  /**
   * Conversation key: the sorted, comma-joined pubkeys of everyone in the room
   * except the current user (or the user's own pubkey for "Saved messages").
   */
  conversationId: string;
  /** Delivery state for messages composed on this device. Never persisted. */
  status?: DeliveryStatus;
  /** For nostr.buzz groups: the epoch pubkey the message was wrapped to. */
  via?: string;
  /** Object URL for a file that is still uploading. Never persisted. */
  localPreviewUrl?: string;
  /** MIME type of a file that is still uploading. Never persisted. */
  localPreviewType?: string;
  /** How far a video being sent is compressed, from 0 to 1. Never persisted. */
  compressing?: number;
  /** Who opened this view once message, as far as this account knows. Worked out from their notes, never persisted. */
  openedBy?: readonly string[];
  /** A shared list as everyone's changes left it. Worked out from their notes, never persisted. */
  list?: SharedList;
}

/** Rumor kinds this client understands inside NIP-17 gift wraps. */
export const DM_KIND = {
  legacy: 4,
  deletion: 5,
  reaction: 7,
  chat: 14,
  file: 15,
  /** A voice or video call offer (see lib/calls/protocol.ts). */
  call: 1447,
  /** Read receipt: "I have read this chat up to the time in the `until` tag". */
  read: 9491,
} as const;

/** Kinds that render as a bubble in the timeline. */
export const VISIBLE_KINDS: ReadonlySet<number> = new Set([DM_KIND.legacy, DM_KIND.chat, DM_KIND.file, DM_KIND.call]);

export interface ReactionGroup {
  key: string;
  emoji: string;
  custom?: CustomEmoji;
  pubkeys: string[];
  /** When each of them reacted, in seconds: a poll counts votes by it. */
  times: Record<string, number>;
  /** Exact notification receipts for eligible incoming reactions represented by this button. */
  readIds: string[];
  /** The current user's reaction rumor for this emoji (used to toggle it off). */
  mine?: ChatMessage;
}

export interface Conversation {
  id: string;
  /** Everyone except the current user (or just the user for "Saved messages"). */
  participants: string[];
  isSelf: boolean;
  isGroup: boolean;
  /** Visible messages, oldest first. Deleted messages are removed and edits applied. */
  messages: ChatMessage[];
  /** Reactions keyed by the id of the message they target. */
  reactions: Map<string, ReactionGroup[]>;
  /** Ids of messages that replaced an earlier (deleted) message with the same timestamp. */
  editedIds: Set<string>;
  lastMessage?: ChatMessage;
  lastActivity: number;
  unreadCount: number;
  /** Those messages. With topics they are not always the last ones. */
  unread: ChatMessage[];
  /** Unread messages that @mention the current user. */
  unreadMentions: number;
  subject?: string;
  /**
   * True when the user never replied and follows none of the participants.
   * Shown in the "Requests" tab, and buzzes from them don't shake the app by default.
   */
  isRequest: boolean;
  usesLegacy: boolean;
  /** Protocol of the latest visible incoming message, used by Automatic sending. */
  lastIncomingProtocol?: DMProtocol;
  /** Unix seconds up to which the other person has read this chat (one-to-one chats; 0 if unknown). */
  peerReadUntil: number;
  /** Disappearing messages timer in seconds (0 = off), set by the newest timer message. */
  disappearAfter: number;
  /** Set for nostr.buzz groups (groups with their own npub). */
  group?: GroupView;
  /** In a group: when the current user last wrote (0 = never), for slow mode. */
  lastPostAt?: number;
  /** Brought over from this app as a chat of its own: to read, not to write in. */
  importedFrom?: string;
  /** What changed in the group and who did it, newest first. */
  groupLog?: LogEntry[];
  /** In a group with topics: message id -> topic id (empty for General). */
  topicOf?: ReadonlyMap<string, string>;
  /** In a group with topics: topic id -> what is unread there. */
  topicUnread?: ReadonlyMap<string, { count: number; mentions: number }>;
}
