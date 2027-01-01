/**
 * The names the user gave to people, for whoever draws a name. Kept and synced by contactNotes.ts;
 * this file stays small because the service worker carries it too.
 */
let nicknames: ReadonlyMap<string, string> = new Map();
const listeners = new Set<() => void>();

export const allNicknames = () => nicknames;
export const nicknameOf = (pubkey: string): string | undefined => nicknames.get(pubkey);

export function setNicknames(next: ReadonlyMap<string, string>): void {
  nicknames = next;
  for (const listener of listeners) listener();
}

export function subscribeNicknames(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
