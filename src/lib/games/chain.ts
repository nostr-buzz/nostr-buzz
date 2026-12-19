import type { NostrEvent } from '@nostrify/nostrify';

/** One step of a game: it names the step before it (`prev`) and its own number (`n`). */
export interface ChainStep {
  event: NostrEvent;
  n: number;
  prev: string;
}

/**
 * The end of the longest valid line of steps from `start`. Each step names one parent, so the
 * steps form a tree; at a fork the lower event id is tried first and wins a tie.
 */
export function longestChain<S extends { last: { id: string; n: number } }, T extends ChainStep>(
  start: S,
  children: ReadonlyMap<string, T[]>,
  apply: (state: S, step: T) => S | undefined,
): S {
  const best = (state: S): S => {
    let chosen = state;
    const options = [...(children.get(state.last.id) ?? [])].sort((a, b) => (a.event.id < b.event.id ? -1 : 1));
    for (const step of options) {
      const next = apply(state, step);
      if (!next) continue;
      const end = best(next);
      if (end.last.n > chosen.last.n) chosen = end;
    }
    return chosen;
  };
  return best(start);
}
