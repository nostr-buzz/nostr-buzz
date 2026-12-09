import { nip19 } from 'nostr-tools';

import { GROUP_JOIN_CONTENT, isGroupInvite, isGroupJoin } from '@/lib/groups/groups';

import { isVideoCall } from '@/lib/calls/protocol';
import { isLocationMessage } from '@/lib/location';
import { hasSupporterProof } from '@/lib/supporterBadge';

import { DM_KIND, type Rumor } from './types';

const HEX64 = /^[0-9a-f]{64}$/;

/** Groups bigger than this should use a different scheme (NIP-17 guidance). */
export const MAX_GROUP_PARTICIPANTS = 10;

export const BUZZ_TAG = 'buzz';
/** A bomb is a louder buzz: it carries both tags, so older apps still feel a buzz. */
export const BOMB_TAG = 'bomb';

/** Window event (detail = message id) asking the open chat to scroll to a message. */
export const JUMP_TO_MESSAGE_EVENT = 'nostr-buzz:jump-to-message';

/** Scrolls the open chat to a message and puts focus on it, for keyboard and screen reader users. */
export function jumpToMessage(id: string) {
  window.dispatchEvent(new CustomEvent(JUMP_TO_MESSAGE_EVENT, { detail: id }));
  // The timeline may need to mount an older page before the message can take focus.
  requestAnimationFrame(() => {
    const target = document.getElementById(`msg-${id}`);
    if (!target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  });
}
export const BUZZ_CONTENT = 'BUZZ!!! 🐝';
export const BOMB_CONTENT = 'BOOM!!! 💣';

/** Everyone in a NIP-17 room: the author plus every `p` tag. */
export function getParticipants(rumor: Pick<Rumor, 'pubkey' | 'tags'>): string[] {
  const set = new Set<string>([rumor.pubkey]);
  for (const [name, value] of rumor.tags) {
    if (name === 'p' && value && HEX64.test(value)) set.add(value);
  }
  return [...set];
}

/** Stable conversation key for a set of participants, from the current user's point of view. */
export function conversationIdFromParticipants(participants: string[], me: string): string {
  const others = [...new Set(participants.filter((p) => p !== me))].sort();
  return others.length > 0 ? others.join(',') : me;
}

/** The pubkeys a conversation id refers to (other participants, or the user for self-chat). */
export function participantsFromConversationId(id: string): string[] {
  return id.split(',').filter((p) => HEX64.test(p));
}

/** Encode a conversation id for use in a URL: npubs joined by commas. */
export function conversationRoute(id: string): string {
  const npubs = participantsFromConversationId(id).map((p) => nip19.npubEncode(p));
  return `/chat/${npubs.join(',')}`;
}

/** Decode a `/chat/:id` param (npub / nprofile / hex, comma separated) into a conversation id. */
export function conversationIdFromRoute(param: string | undefined, me: string): string | undefined {
  if (!param) return undefined;
  const pubkeys: string[] = [];
  for (const part of decodeURIComponent(param).split(',')) {
    const value = part.trim();
    if (!value) continue;
    if (HEX64.test(value)) {
      pubkeys.push(value);
      continue;
    }
    try {
      const decoded = nip19.decode(value);
      if (decoded.type === 'npub') pubkeys.push(decoded.data);
      else if (decoded.type === 'nprofile') pubkeys.push(decoded.data.pubkey);
      else return undefined;
    } catch {
      return undefined;
    }
  }
  if (pubkeys.length === 0) return undefined;
  const id = conversationIdFromParticipants(pubkeys, me);
  if (participantsFromConversationId(id).length > MAX_GROUP_PARTICIPANTS) return undefined;
  return id;
}

/** A buzz or a bomb (every bomb is also a buzz). */
export function isBuzz(message: Pick<Rumor, 'kind' | 'tags'>): boolean {
  // Legacy NIP-04 chats carry the same tag on the kind 4 event (see NIP.md).
  if (message.kind !== DM_KIND.chat && message.kind !== DM_KIND.legacy) return false;
  return message.tags.some(([name, value]) => name === 't' && (value === BUZZ_TAG || value === BOMB_TAG));
}

/**
 * A bomb that really explodes: tagged as one and carrying its sender's supporter award. One
 * without a valid award is shown as the buzz it also is.
 */
export function isBomb(message: Pick<Rumor, 'kind' | 'tags' | 'pubkey'>): boolean {
  if (message.kind !== DM_KIND.chat && message.kind !== DM_KIND.legacy) return false;
  if (!message.tags.some(([name, value]) => name === 't' && value === BOMB_TAG)) return false;
  return hasSupporterProof(message.tags, message.pubkey);
}

/** The id of the message this one replies to (first `e` tag), if any. */
export function getReplyTarget(message: Pick<Rumor, 'tags'>): string | undefined {
  const tag = message.tags.find(([name, value]) => name === 'e' && value && HEX64.test(value));
  return tag?.[1];
}

export function getSubject(message: Pick<Rumor, 'tags'>): string | undefined {
  const subject = message.tags.find(([name]) => name === 'subject')?.[1]?.trim();
  return subject || undefined;
}

export function getTagValue(message: Pick<Rumor, 'tags'>, name: string): string | undefined {
  return message.tags.find(([n]) => n === name)?.[1];
}

/** A short, human preview of a message for chat lists and notifications. */
export function messagePreview(message: Pick<Rumor, 'kind' | 'tags' | 'content'> & Partial<Pick<Rumor, 'pubkey'>>): string {
  if (message.kind === DM_KIND.call) return isVideoCall(message) ? '📹 Video call' : '📞 Voice call';
  if (message.pubkey && isBomb({ ...message, pubkey: message.pubkey })) return '💣 BOOM!!!';
  if (isBuzz(message)) return '🐝 BUZZ!!!';
  if (isGroupInvite(message)) return '📨 Group invite';
  if (isGroupJoin(message)) return GROUP_JOIN_CONTENT;
  if (/^lightning:lnbc[0-9]/i.test(message.content)) return 'Payment request';
  if (/^Payment (received|proof)\nbuzz-payment-v1:/.test(message.content)) return 'Payment update';
  if (message.kind === DM_KIND.file) {
    const type = getTagValue(message, 'file-type') ?? '';
    if (type.startsWith('image/')) return '📷 Photo';
    if (type.startsWith('video/')) return '🎬 Video';
    if (type.startsWith('audio/')) return '🎵 Audio';
    return '📎 File';
  }
  const text = message.content.replace(/\s+/g, ' ').trim();
  if (/^https:\/\/\S+\.(?:png|jpe?g|gif|webp|avif)(?:\?\S*)?$/i.test(text)) return '📷 Photo';
  if (isLocationMessage(text)) return '📍 Location';
  return text;
}
