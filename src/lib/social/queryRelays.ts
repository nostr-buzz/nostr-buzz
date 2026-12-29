import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import type { useNostr } from '@nostrify/react';

type Pool = ReturnType<typeof useNostr>['nostr'];

/**
 * Ask each relay separately and merge the answers.
 *
 * The shared pool ends a query shortly after the FIRST relay says it is done, so a relay that
 * quickly answers "nothing" hides what the others are still sending. Here a query finishes when
 * every relay has answered, 1.5 s after the first relay that returned something, or after 8 s.
 */
export function queryRelays(
  nostr: Pool,
  relays: string[],
  filters: NostrFilter[],
  signal: AbortSignal,
  { grace = 1500, max = 8000, onAnswer, onEvents }: {
    grace?: number; max?: number; onAnswer?: (relay: string) => void;
    /** What each relay sent, as it comes. */
    onEvents?: (events: NostrEvent[]) => void;
  } = {},
): Promise<NostrEvent[]> {
  return new Promise((resolve) => {
    const events = new Map<string, NostrEvent>();
    const controller = new AbortController();
    let pending = relays.length;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(graceTimer);
      clearTimeout(maxTimer);
      signal.removeEventListener('abort', finish);
      controller.abort();
      resolve([...events.values()]);
    };
    const maxTimer = setTimeout(finish, max);
    if (signal.aborted) return finish();
    signal.addEventListener('abort', finish);
    if (pending === 0) return finish();

    const relaySignal = AbortSignal.any([signal, controller.signal]);
    for (const url of relays) {
      nostr
        .relay(url)
        .query(filters, { signal: relaySignal })
        .then(
          (list) => {
            if (!done) onAnswer?.(url);
            for (const event of list) events.set(event.id, event);
            if (list.length > 0 && !done) onEvents?.(list);
            if (list.length > 0 && !graceTimer) graceTimer = setTimeout(finish, grace);
          },
          () => undefined,
        )
        .finally(() => {
          if (--pending === 0) finish();
        });
    }
  });
}
