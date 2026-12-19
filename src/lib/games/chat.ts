/**
 * The chat of one game. It belongs to that game alone: messages travel in ephemeral gift wraps
 * (kind 21059), which relays pass on and never keep, and this device holds them in memory only
 * until the game ends. Nothing reaches the ordinary chat.
 */
import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';
import { finalizeEvent, generateSecretKey, nip44 } from 'nostr-tools';

import { createRumor, nowSeconds, sealRumor, unwrapGiftWrap } from '@/lib/dm/nip17';
import type { Rumor } from '@/lib/dm/types';

/** NIP-59 ephemeral gift wrap. */
export const GAME_CHAT_WRAP = 21059;
/** The rumor inside is an ordinary NIP-17 chat message that names the game in an `e` tag. */
const CHAT_KIND = 14;
export const GAME_CHAT_MAX = 1000;
/** How many messages of one game are kept. */
const KEPT = 200;
/** A message dated further than this from now is not from this sitting. */
const DRIFT_SECONDS = 600;

export interface GameChatMessage {
  id: string;
  pubkey: string;
  created_at: number;
  content: string;
  /** Set on this device's own messages until they are out (or could not go). */
  status?: 'sending' | 'failed';
}

const EMPTY: readonly GameChatMessage[] = [];
const rooms = new Map<string, readonly GameChatMessage[]>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

export function subscribeGameChat(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The game's messages, oldest first. The same list is returned until it changes. */
export function gameChatMessages(gameId: string): readonly GameChatMessage[] {
  return rooms.get(gameId) ?? EMPTY;
}

/** Adds a message, or settles one already there (a copy that came back, or a send that ended). */
export function putGameChat(gameId: string, message: GameChatMessage) {
  const room = rooms.get(gameId) ?? EMPTY;
  const index = room.findIndex((item) => item.id === message.id);
  if (index !== -1) {
    if (room[index].status === message.status) return;
    // A copy from the relay means it went out, whatever the send itself reported.
    rooms.set(gameId, room.map((item, at) => (at === index ? { ...item, status: message.status } : item)));
  } else {
    rooms.set(gameId, [...room, message].sort((a, b) => a.created_at - b.created_at).slice(-KEPT));
  }
  changed();
}

/** The game ended: its chat is gone. */
export function clearGameChat(gameId: string) {
  if (rooms.delete(gameId)) changed();
}

function wrapFor(seal: NostrEvent, recipient: string, gameId: string): NostrEvent {
  const key = generateSecretKey();
  const content = nip44.v2.encrypt(JSON.stringify(seal), nip44.v2.utils.getConversationKey(key, recipient));
  const wrap = finalizeEvent({ kind: GAME_CHAT_WRAP, content, created_at: nowSeconds(), tags: [['p', recipient], ['e', gameId]] }, key);
  key.fill(0);
  return wrap;
}

/**
 * A message for everyone in the game: one sealed copy each, the sender included (their other
 * devices). Returns the message and the wraps to publish.
 */
export async function writeGameChat(signer: NostrSigner, me: string, gameId: string, players: readonly string[], text: string): Promise<{ message: GameChatMessage; wraps: NostrEvent[] }> {
  const content = text.trim().slice(0, GAME_CHAT_MAX);
  const rumor = createRumor({ pubkey: me, kind: CHAT_KIND, content, tags: [['e', gameId], ...players.filter((player) => player !== me).map((player) => ['p', player])] });
  const wraps: NostrEvent[] = [];
  // One at a time: a signer that asks the user shows its requests in order.
  for (const player of new Set(players)) wraps.push(wrapFor(await sealRumor(signer, rumor, player), player, gameId));
  return { message: { id: rumor.id, pubkey: me, created_at: rumor.created_at, content }, wraps };
}

/** What a rumor says in this game's chat, or nothing if it does not belong there. */
export function parseGameChat(rumor: Rumor, gameId: string, players: readonly string[]): GameChatMessage | undefined {
  if (rumor.kind !== CHAT_KIND || !players.includes(rumor.pubkey)) return undefined;
  if (!rumor.tags.some(([name, value]) => name === 'e' && value === gameId)) return undefined;
  const content = rumor.content.trim();
  if (!content || content.length > GAME_CHAT_MAX || Math.abs(rumor.created_at - nowSeconds()) > DRIFT_SECONDS) return undefined;
  return { id: rumor.id, pubkey: rumor.pubkey, created_at: rumor.created_at, content };
}

/** Opens a wrap addressed to this player. Throws when it is not readable or not theirs. */
export async function readGameChat(signer: NostrSigner, wrap: NostrEvent, gameId: string, players: readonly string[]): Promise<GameChatMessage | undefined> {
  if (wrap.kind !== GAME_CHAT_WRAP) return undefined;
  return parseGameChat(await unwrapGiftWrap(signer, wrap), gameId, players);
}
