/**
 * The chat of one game. It belongs to that game alone and lasts as long as it: every message is
 * a signed event (kind 8194) that names the game, its text encrypted to the player it is for.
 * When the game ends each player deletes their own, and nothing ever reaches the ordinary chat.
 */
import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';

export const GAME_CHAT_KIND = 8194;
export const GAME_CHAT_MAX = 1000;
/** How many messages of one game are kept. */
const KEPT = 300;
/** Relays that honour NIP-40 drop a message by then even if nobody deleted it. */
const LIFETIME_SECONDS = 30 * 24 * 3600;
const MARK = /^[0-9a-f]{16}$/;

export interface GameChatMessage {
  /** The same for every copy of one message: its author and the mark they gave it. */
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
const tagOf = (event: Pick<NostrEvent, 'tags'>, name: string) => event.tags.find((tag) => tag[0] === name)?.[1];

export function subscribeGameChat(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The game's messages, oldest first. The same list is returned until it changes. */
export function gameChatMessages(gameId: string): readonly GameChatMessage[] {
  return rooms.get(gameId) ?? EMPTY;
}

export const hasGameChat = (gameId: string, id: string) => !!rooms.get(gameId)?.some((message) => message.id === id);

/** Adds a message, or settles one already there (a copy from a relay, or a send that ended). */
export function putGameChat(gameId: string, message: GameChatMessage) {
  const room = rooms.get(gameId) ?? EMPTY;
  const index = room.findIndex((item) => item.id === message.id);
  if (index !== -1) {
    if (room[index].status === message.status) return;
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

/** A message as it is shown at once, before anything is encrypted or sent. */
export function draftGameChat(me: string, text: string): GameChatMessage & { mark: string } {
  const mark = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { id: `${me}:${mark}`, mark, pubkey: me, created_at: Math.floor(Date.now() / 1000), content: text.trim().slice(0, GAME_CHAT_MAX) };
}

/** The events that carry a message: one for each other player, encrypted to them. */
export async function signGameChat(signer: NostrSigner, gameId: string, players: readonly string[], draft: GameChatMessage & { mark: string }): Promise<NostrEvent[]> {
  if (!signer.nip44) throw new Error('This login cannot encrypt.');
  const events: NostrEvent[] = [];
  // One at a time: a signer that asks the user shows its requests in order.
  for (const player of new Set(players)) {
    if (player === draft.pubkey) continue;
    events.push(await signer.signEvent({
      kind: GAME_CHAT_KIND,
      content: await signer.nip44.encrypt(player, draft.content),
      created_at: draft.created_at,
      tags: [['e', gameId], ['p', player], ['m', draft.mark], ['expiration', String(draft.created_at + LIFETIME_SECONDS)], ['alt', 'A private message in a game on nostr.buzz']],
    }));
  }
  return events;
}

/**
 * Whose message an event is and who can read it here, or nothing when it is not this player's
 * to read: it must be of this game, between two of its players, one of them the reader.
 */
export function gameChatHeader(event: NostrEvent, gameId: string, players: readonly string[], me: string): { id: string; other: string } | undefined {
  if (event.kind !== GAME_CHAT_KIND || tagOf(event, 'e') !== gameId || !players.includes(event.pubkey)) return undefined;
  const to = tagOf(event, 'p');
  const mark = tagOf(event, 'm');
  if (!to || !mark || !MARK.test(mark) || !players.includes(to) || to === event.pubkey) return undefined;
  // The author reads their own message from the copy made for someone else.
  const other = event.pubkey === me ? to : to === me ? event.pubkey : undefined;
  return other ? { id: `${event.pubkey}:${mark}`, other } : undefined;
}

/** Decrypts a message whose header was accepted. */
export async function openGameChat(signer: NostrSigner, event: NostrEvent, header: { id: string; other: string }): Promise<GameChatMessage | undefined> {
  if (!signer.nip44) return undefined;
  const content = (await signer.nip44.decrypt(header.other, event.content)).trim();
  if (!content || content.length > GAME_CHAT_MAX) return undefined;
  return { id: header.id, pubkey: event.pubkey, created_at: event.created_at, content };
}
