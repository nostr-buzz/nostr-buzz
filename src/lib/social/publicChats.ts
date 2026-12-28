/**
 * Public chats (NIP-28): chat rooms anyone can read and write in, kept on ordinary relays. A room
 * is its kind 40 event; its maker renames it with kind 41. Hiding a message (43) or a person (44)
 * changes only what the one who hid them sees.
 */
import type { NostrEvent } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { sanitizeUrl } from '@/lib/sanitize';
import { articleRelayHints } from '@/lib/social/articles';

export const CHAT_CREATE = 40;
export const CHAT_META = 41;
export const CHAT_MESSAGE = 42;
export const CHAT_HIDE = 43;
export const CHAT_MUTE = 44;
/** NIP-51: the public chats a person keeps. */
export const CHAT_LIST = 10005;

const HEX = /^[0-9a-f]{64}$/;

export interface PublicChat {
  id: string;
  /** Who made it: only they can rename it. */
  owner: string;
  name: string;
  about?: string;
  picture?: string;
  relays: string[];
  createdAt: number;
  /** The details as published, so a change keeps what this app doesn't show. */
  raw: Record<string, unknown>;
}

function details(event: NostrEvent): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(event.content);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

const text = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) || undefined : undefined;

/** A room from its kind 40, with the newest kind 41 its maker signed. Rooms without a name are left out. */
export function parsePublicChat(event: NostrEvent, updates: readonly NostrEvent[] = []): PublicChat | undefined {
  if (event.kind !== CHAT_CREATE) return undefined;
  const update = updates
    .filter((item) => item.kind === CHAT_META && item.pubkey === event.pubkey && item.tags.some(([name, id]) => name === 'e' && id === event.id))
    .sort((a, b) => b.created_at - a.created_at)[0];
  const raw = { ...details(event), ...(update && details(update)) };
  const name = text(raw.name, 80);
  if (!name) return undefined;
  return {
    id: event.id,
    owner: event.pubkey,
    name,
    about: text(raw.about, 600),
    picture: sanitizeUrl(typeof raw.picture === 'string' ? raw.picture : undefined),
    relays: articleRelayHints(Array.isArray(raw.relays) ? raw.relays.filter((url): url is string => typeof url === 'string').slice(0, 8) : []),
    createdAt: event.created_at,
    raw,
  };
}

/** The room a message was written in: its `root`, or in old messages its first `e`. */
export function chatOf(message: NostrEvent): string | undefined {
  const tags = message.tags.filter(([name, id]) => name === 'e' && HEX.test(id ?? ''));
  return (tags.find((tag) => tag[3] === 'root') ?? tags[0])?.[1];
}

/** Tags of a message in `chat`, maybe answering another one. */
export function chatMessageTags(chat: Pick<PublicChat, 'id'>, relay: string, replyTo?: NostrEvent): string[][] {
  return [
    ['e', chat.id, relay, 'root'],
    ...(replyTo ? [['e', replyTo.id, relay, 'reply'], ['p', replyTo.pubkey, relay]] : []),
  ];
}

/** Messages and people the account hid, from its own kind 43 and 44 events. */
export function hiddenInChats(events: readonly NostrEvent[], me: string | undefined): { messages: ReadonlySet<string>; people: ReadonlySet<string> } {
  const messages = new Set<string>();
  const people = new Set<string>();
  for (const event of events) {
    if (event.pubkey !== me) continue;
    for (const [name, value] of event.tags) {
      if (!HEX.test(value ?? '')) continue;
      if (event.kind === CHAT_HIDE && name === 'e') messages.add(value);
      if (event.kind === CHAT_MUTE && name === 'p') people.add(value);
    }
  }
  return { messages, people };
}

export function publicChatRoute(id: string, relays: readonly string[] = []): string {
  return `/social/chats/${nip19.neventEncode({ id, kind: CHAT_CREATE, relays: relays.slice(0, 3) })}`;
}

/** The room an address names: a nevent (with relays), a note, or a bare id. */
export function parseChatParam(value: string | undefined): { id: string; relays: string[] } | undefined {
  if (!value) return undefined;
  if (HEX.test(value)) return { id: value, relays: [] };
  try {
    const decoded = nip19.decode(value);
    if (decoded.type === 'note') return { id: decoded.data, relays: [] };
    if (decoded.type === 'nevent') return { id: decoded.data.id, relays: articleRelayHints(decoded.data.relays ?? []) };
  } catch { /* Not an id. */ }
  return undefined;
}
