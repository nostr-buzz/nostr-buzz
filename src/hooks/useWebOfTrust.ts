import { useNostr } from '@nostrify/react';
import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useTrustScores } from '@/hooks/useTrustScore';
import { type Verdict, WebOfTrust } from '@/lib/social/webOfTrust';

type Pool = ReturnType<typeof useNostr>['nostr'];

/** With fewer follows than this, "your network" is too small to judge anyone by. */
export const MIN_FOLLOWS = 5;

const stores = new Map<string, WebOfTrust>();
function storeFor(pool: Pool, owner: string): WebOfTrust {
  let store = stores.get(owner);
  if (!store) {
    store = new WebOfTrust(pool, owner);
    stores.set(owner, store);
  }
  return store;
}

const unsubscribed = () => () => {};
const noVersion = () => 0;
const EMPTY: ReadonlySet<string> = new Set();
const NONE: readonly string[] = [];

export interface Outsiders {
  /** People to fold away: outside your network, or not checked yet. */
  outside: ReadonlySet<string>;
  /** Some of them are still being checked. */
  checking: boolean;
  /** The filter is on: the setting, and a network big enough to judge by. */
  active: boolean;
}

/** Sorted out once per answer: `version` only marks that the store has news. */
function judge(store: WebOfTrust, _version: number, pubkeys: readonly string[], inside: (pubkey: string) => boolean) {
  const outside = new Set<string>();
  const ask: string[] = [];
  for (const pubkey of pubkeys) {
    if (inside(pubkey)) continue;
    const verdict: Verdict = store.verdict(pubkey);
    if (verdict === 'out') outside.add(pubkey);
    else if (verdict === 'checking') {
      outside.add(pubkey);
      ask.push(pubkey);
    }
  }
  return { outside, ask };
}

/**
 * Which of `pubkeys` are outside your network (not you, not followed by you or by anyone you
 * follow), while the spam filter is on. Someone not checked yet counts as outside until the
 * answer comes, so spam doesn't flash up first; when the relays can't be asked, they count as
 * inside, so nothing is hidden because of a bad connection. Someone outside with a trust score
 * at or above the chosen threshold (NIP-85) is let in.
 */
export function useOutsiders(pubkeys: readonly string[]): Outsiders {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { settings } = useChatSettings();
  const follows = useFollows(user?.pubkey).data;
  const me = user?.pubkey;
  const active = !!me && settings.spamFilter && (follows?.length ?? 0) >= MIN_FOLLOWS;
  const store = active && me ? storeFor(nostr, me) : undefined;
  const version = useSyncExternalStore(store?.subscribe ?? unsubscribed, store?.getVersion ?? noVersion, store?.getVersion ?? noVersion);
  const followed = useMemo(() => new Set(follows), [follows]);

  // Before asking: the store judges by the same follows as this render.
  useEffect(() => {
    if (store && follows) store.setFollows(follows);
  }, [store, follows]);

  const { outside, ask } = useMemo(
    () => store ? judge(store, version, pubkeys, (pubkey) => pubkey === me || followed.has(pubkey)) : { outside: EMPTY, ask: [] },
    [store, version, pubkeys, me, followed],
  );

  useEffect(() => {
    if (store && ask.length) store.request(ask);
  }, [store, ask]);

  const threshold = settings.trustScores ? settings.trustThreshold : 0;
  const strangers = useMemo(() => (threshold > 0 && outside.size ? [...outside] : NONE), [threshold, outside]);
  const scores = useTrustScores(strangers);
  const kept = useMemo(() => {
    if (!threshold || !scores.size) return outside;
    const next = new Set(outside);
    for (const [pubkey, score] of scores) if (score.rank >= threshold) next.delete(pubkey);
    return next;
  }, [outside, scores, threshold]);

  return { outside: kept, checking: ask.length > 0, active };
}
