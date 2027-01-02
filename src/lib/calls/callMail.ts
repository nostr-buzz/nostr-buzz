/** Nobody answered: the chat opens with its recorder already running. */
export type CallMail = 'voice' | 'video';

/** An order this old was for a chat that never opened, or whose recorder stayed busy. */
const FRESH_MS = 60_000;

let order: { chat: string; kind: CallMail; at: number } | undefined;
const listeners = new Set<() => void>();

export function leaveCallMail(chat: string, kind: CallMail): void {
  order = { chat, kind, at: Date.now() };
  for (const listener of listeners) listener();
}

/** What this chat should record now, once. */
export function takeCallMail(chat: string): CallMail | undefined {
  if (order?.chat !== chat) return undefined;
  const { kind, at } = order;
  order = undefined;
  return Date.now() - at < FRESH_MS ? kind : undefined;
}

export function onCallMail(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
