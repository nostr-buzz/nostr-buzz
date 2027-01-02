import { parseGroupCall } from '@/lib/calls/groupCallMessage';
import { nip19 } from 'nostr-tools';

import { recoveryNote, RECOVERY_PREVIEW } from '@/lib/dm/recoveryNote';
import { INVITE_ANSWER, isInviteAnswer } from '@/lib/dm/inviteAnswer';
import { GROUP_JOIN_CONTENT, isGroupInvite, isGroupJoin } from '@/lib/groups/groups';

import { isVideoCall } from '@/lib/calls/protocol';
import { liveUntil } from '@/lib/dm/liveLocation';
import { isLocationMessage } from '@/lib/location';
import { stripFormatting } from '@/lib/messageParts';
import { hasSupporterProof, PROOF_TAG } from '@/lib/supporterBadge';

import { gameInvitePreview } from '@/lib/games/combs';

import { DM_KIND, type Rumor } from './types';
import { isViewOnce } from './viewOnce';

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

/** Whether a saved address opens one of these chats. One that can't be read counts, to be safe. */
export function opensOneOf(url: string, chats: readonly string[], me: string): boolean {
  const route = /^\/chat\/([^/?#]+)/.exec(url)?.[1];
  if (!route || !chats.length) return false;
  const id = conversationIdFromRoute(route, me);
  return !id || chats.includes(id);
}

/** A buzz or a bomb (every bomb is also a buzz). */
export function isBuzz(message: Pick<Rumor, 'kind' | 'tags'>): boolean {
  // Legacy NIP-04 chats carry the same tag on the kind 4 event (see NIP.md).
  if (message.kind !== DM_KIND.chat && message.kind !== DM_KIND.legacy) return false;
  return message.tags.some(([name, value]) => name === 't' && (value === BUZZ_TAG || value === BOMB_TAG));
}

/**
 * Effects a supporter can send: a buzz with a show on top. Each is a buzz tagged with its name
 * (`t`), so apps that don't know it still buzz. Rain also names its emoji in a `rain` tag.
 */
export const EFFECT_NAMES = [BOMB_TAG, 'fireworks', 'hearts', 'rain'] as const;
export type EffectName = (typeof EFFECT_NAMES)[number];
export const RAIN_TAG = 'rain';

export interface ChatEffect {
  name: EffectName;
  /** The emoji that rains (rain only). */
  emoji?: string;
}

const PICTOGRAPHIC = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

/** `value` if it is exactly one emoji (one grapheme), as rain may carry; anything else is refused. */
export function oneEmoji(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value || value.length > 16 || !PICTOGRAPHIC.test(value)) return undefined;
  if (typeof Intl.Segmenter === 'function') {
    let graphemes = 0;
    for (const _ of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)) {
      if (++graphemes > 1) return undefined;
    }
    return value;
  }
  return [...value].length <= 8 && !/[\p{Cc}\s]/u.test(value) ? value : undefined;
}

/**
 * The effect a message carries, if it really plays: tagged as one and carrying its sender's
 * supporter award. One without a valid award is shown as the buzz it also is.
 */
export function chatEffect(message: Pick<Rumor, 'kind' | 'tags' | 'pubkey'>): ChatEffect | undefined {
  if (message.kind !== DM_KIND.chat && message.kind !== DM_KIND.legacy) return undefined;
  const named = new Set(message.tags.filter(([name]) => name === 't').map(([, value]) => value));
  const name = EFFECT_NAMES.find((effect) => named.has(effect));
  if (!name || !hasSupporterProof(message.tags, message.pubkey)) return undefined;
  if (name !== 'rain') return { name };
  const emoji = oneEmoji(message.tags.find(([tag]) => tag === RAIN_TAG)?.[1]);
  return emoji ? { name, emoji } : undefined;
}

export function isBomb(message: Pick<Rumor, 'kind' | 'tags' | 'pubkey'>): boolean {
  return chatEffect(message)?.name === BOMB_TAG;
}

/** The effect's symbol, for notifications and previews. */
export function effectMark(effect: ChatEffect): string {
  return effect.name === 'bomb' ? '💣' : effect.name === 'fireworks' ? '🎆' : effect.name === 'hearts' ? '💖' : effect.emoji ?? '🎉';
}

/** The app's own drawn picture of an effect, for a notification's icon: its title is text and cannot hold one. */
export const EFFECT_PICTURES = { bomb: '/icons/effect-bomb.png', fireworks: '/icons/effect-fireworks.png' } as const;

export function effectPicture(effect: ChatEffect): string | undefined {
  return effect.name === 'bomb' || effect.name === 'fireworks' ? EFFECT_PICTURES[effect.name] : undefined;
}

/** What the effect shouts, in English like BUZZ!!! (translated where it is shown in the app). */
export function effectShout(effect: ChatEffect): string {
  if (effect.name === 'rain') return effectMark(effect).repeat(3);
  return effect.name === 'bomb' ? 'BOOM!!!' : effect.name === 'fireworks' ? 'WOOHOO!!!' : 'LOVE!!!';
}

/** The message text, which other apps show. */
export function effectContent(effect: ChatEffect): string {
  return effect.name === 'bomb' ? BOMB_CONTENT : effect.name === 'rain' ? effectShout(effect) : `${effectShout(effect)} ${effectMark(effect)}`;
}

/** Tags for sending an effect: buzz, its name, the rain emoji and the sender's award. */
export function effectTags(effect: ChatEffect, award: string): ['t' | typeof RAIN_TAG | typeof PROOF_TAG, string][] {
  return [
    ['t', BUZZ_TAG],
    ['t', effect.name],
    ...(effect.name === 'rain' && effect.emoji ? [[RAIN_TAG, effect.emoji] as [typeof RAIN_TAG, string]] : []),
    [PROOF_TAG, award],
  ];
}

/** The id of the message this one replies to (first `e` tag), if any. */
export function getReplyTarget(message: Pick<Rumor, 'tags'>): string | undefined {
  const tag = message.tags.find(([name, value]) => name === 'e' && value && HEX64.test(value));
  return tag?.[1];
}

/** The longest part of a message a reply may quote. */
export const MAX_QUOTE = 500;

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The picked text as a quote of this message, when the message really says it. */
export function quoteOf(target: Pick<Rumor, 'content'>, picked: string | undefined): string | undefined {
  const quote = picked?.trim();
  if (!quote || quote.length > MAX_QUOTE) return undefined;
  return flat(stripFormatting(target.content)).includes(flat(quote)) ? quote : undefined;
}

/** The part of the replied message a reply quotes (`quote` tag). A quote the message does not hold is dropped. */
export function getReplyQuote(message: Pick<Rumor, 'tags'>, target: Pick<Rumor, 'content'>): string | undefined {
  return quoteOf(target, message.tags.find(([name]) => name === 'quote')?.[1]);
}

export function getSubject(message: Pick<Rumor, 'tags'>): string | undefined {
  const subject = message.tags.find(([name]) => name === 'subject')?.[1]?.trim();
  return subject || undefined;
}

export function getTagValue(message: Pick<Rumor, 'tags'>, name: string): string | undefined {
  return message.tags.find(([n]) => n === name)?.[1];
}

/** A round video message: a kind 15 video with a `video-note` tag (NIP.md). */
export function isVideoNote(message: Pick<Rumor, 'kind' | 'tags'>): boolean {
  return message.kind === DM_KIND.file && !isViewOnce(message) && getTagValue(message, 'video-note') === '1' && (getTagValue(message, 'file-type') ?? '').startsWith('video/');
}

/**
 * The one-line name of a post, article or listing passed on by itself. Kept free of the app's
 * other modules: the service worker shows the same line in a notification.
 */
function sharedPreview(text: string): string | undefined {
  const match = /^nostr:((?:note|nevent|naddr)1[0-9a-z]+)$/.exec(text);
  if (!match || text.length > 5000) return undefined;
  try {
    const decoded = nip19.decode(match[1]);
    if (decoded.type === 'note') return 'Shared post';
    if (decoded.type === 'nevent') return decoded.data.kind === undefined || decoded.data.kind === 1 ? 'Shared post' : undefined;
    if (decoded.type === 'naddr') return decoded.data.kind === 30023 ? 'Shared article' : decoded.data.kind === 30402 ? 'Shared listing' : undefined;
  } catch { /* Not a reference after all: it stays as written. */ }
  return undefined;
}

/** A short, human preview of a message for chat lists and notifications. */
export function messagePreview(message: Pick<Rumor, 'kind' | 'tags' | 'content'> & Partial<Pick<Rumor, 'pubkey'>>): string {
  if (message.kind === DM_KIND.call) return isVideoCall(message) ? '📹 Video call' : '📞 Voice call';
  const effect = message.pubkey ? chatEffect({ ...message, pubkey: message.pubkey }) : undefined;
  if (effect) return effect.name === 'rain' ? effectShout(effect) : `${effectMark(effect)} ${effectShout(effect)}`;
  if (isBuzz(message)) return '🐝 BUZZ!!!';
  if (isGroupInvite(message)) return '📨 Group invite';
  if (isGroupJoin(message)) return GROUP_JOIN_CONTENT;
  if (isInviteAnswer(message)) return INVITE_ANSWER;
  const recovery = recoveryNote(message);
  if (recovery) return RECOVERY_PREVIEW[recovery];
  if (/^lightning:lnbc[0-9]/i.test(message.content)) return 'Payment request';
  if (/^Payment (received|proof)\nbuzz-payment-v1:/.test(message.content)) return 'Payment update';
  if (/^Split bill:.*\n(?:.*\n)?buzz-split-v1:/.test(message.content)) return '🧾 Split bill';
  if (/^📊 .*\n[\s\S]*\nbuzz-poll-v1:(single|multi)(:end=\d+)?(:quiz=[0-9a-f]+)?$/.test(message.content)) return `📊 ${message.content.split('\n')[0].slice(3).trim()}`;
  if (/^📝 .+\n(?:[☐☑] .+\n)*buzz-list-v1$/u.test(message.content)) return message.content.split('\n')[0];
  if (/\nbuzz-game-v1:[0-9a-f]{64}$/.test(message.content.trim())) return gameInvitePreview(message.content);
  if (parseGroupCall(message.content)) return message.content.startsWith('📹') ? '📹 Group call' : '📞 Group call';
  if (/^🧩 .*\nhttps:\/\/\S+\nbuzz-app-v1(:\S+)?$/.test(message.content.trim())) return message.content.split('\n')[0];
  if (/^Split (paid|marked paid)\nbuzz-split-(paid|mark)-v1:/.test(message.content)) return 'Payment update';
  if (message.kind === DM_KIND.file) {
    const type = getTagValue(message, 'file-type') ?? '';
    if (isViewOnce(message)) return type.startsWith('audio/') ? '🎤 View once voice message' : type.startsWith('video/') ? '🎬 View once video' : '📷 View once photo';
    if (type.startsWith('image/')) return '📷 Photo';
    if (isVideoNote(message)) return '📹 Video message';
    if (type.startsWith('video/')) return '🎬 Video';
    if (type.startsWith('audio/')) return '🎵 Audio';
    // A document goes by its name, like other messengers.
    // eslint-disable-next-line no-control-regex
    const name = (getTagValue(message, 'filename') ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 80);
    return name ? `📎 ${name}` : '📎 File';
  }
  const text = message.content.replace(/\s+/g, ' ').trim();
  // GIFs from the picker live on KLIPY's hosts (src/lib/gifs.ts).
  if (/^https:\/\/(?:static\d?\.klipy\.com\/\S+|\S+\.gif(?:\?\S*)?)$/i.test(text)) return '🎞️ GIF';
  if (/^https:\/\/\S+\.(?:png|jpe?g|webp|avif)(?:\?\S*)?$/i.test(text)) return '📷 Photo';
  if (liveUntil(message) !== undefined) return '📍 Live location';
  if (isLocationMessage(text)) return '📍 Location';
  // A post or article passed on by itself: its long reference says nothing in one line.
  const shared = sharedPreview(text);
  if (shared) return shared;
  // The one-line preview shows the words, not the marks around bold or hidden text.
  return stripFormatting(text);
}
