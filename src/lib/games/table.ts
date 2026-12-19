/**
 * Who the user is playing with right now (a game window is open). People at the same table may
 * ring them, even when they are not followed and have no accepted chat.
 */
const seated = new Map<string, number>();

/** Sits down with these players; the returned function gets up again. */
export function sitWith(players: readonly string[]): () => void {
  for (const player of players) seated.set(player, (seated.get(player) ?? 0) + 1);
  return () => {
    for (const player of players) {
      const left = (seated.get(player) ?? 1) - 1;
      if (left > 0) seated.set(player, left);
      else seated.delete(player);
    }
  };
}

export const atTableWith = (pubkey: string) => seated.has(pubkey);
