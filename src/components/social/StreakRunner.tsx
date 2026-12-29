import { useNostr } from '@nostrify/react';
import { useEffect, useEffectEvent } from 'react';

import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useChangeOwnList } from '@/hooks/useLists';
import { useSocialRelays } from '@/hooks/useSocial';
import { nowSeconds } from '@/lib/dm/nip17';
import { onPublished } from '@/lib/relayPool';
import { queryRelays } from '@/lib/social/queryRelays';
import { readStreak, STREAK, STREAK_KINDS, streakFrom, streakLives, streakTags } from '@/lib/social/streak';

/** Several posts in a row are written down once. */
const WAIT_MS = 60_000;

/** Keeps the account's posting streak, for those who turned it on. */
export function StreakRunner() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { settings } = useChatSettings();
  const relays = useSocialRelays(true);
  const change = useChangeOwnList(STREAK);
  const me = settings.postingStreak ? user?.pubkey : undefined;

  const update = useEffectEvent(async (pubkey: string) => {
    const posts = await queryRelays(nostr, relays, [{ kinds: [...STREAK_KINDS], authors: [pubkey], limit: 300 }], AbortSignal.timeout(15_000));
    const now = nowSeconds();
    const times = posts.filter((event) => event.pubkey === pubkey && event.created_at <= now).map((event) => event.created_at);
    await change.mutateAsync((tags) => {
      const before = readStreak({ kind: STREAK, tags, content: '', created_at: 0, id: '', pubkey, sig: '' });
      const streak = streakFrom(times, before);
      if (!streak || !streakLives(streak, now)) return tags;
      // Nothing new to tell within the same hour.
      if (before && before.start === streak.start && streak.end - before.end < 3600) return tags;
      return [...tags.filter(([name]) => !['start', 'end', 'alt', 'client'].includes(name)), ...streakTags(streak)];
    });
  });

  useEffect(() => {
    if (!me) return;
    let timer: number | undefined;
    const soon = (wait: number) => {
      window.clearTimeout(timer);
      // A streak that could not be written now is repaired from the posts next time.
      timer = window.setTimeout(() => void update(me).catch(() => {}), wait);
    };
    soon(10_000);
    const stop = onPublished((event) => { if (event.pubkey === me && STREAK_KINDS.includes(event.kind)) soon(WAIT_MS); });
    return () => { stop(); window.clearTimeout(timer); };
  }, [me]);

  return null;
}
