import type { NostrEvent } from '@nostrify/nostrify';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useSyncExternalStore } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLiveSocialEvents, useUndeleted } from '@/hooks/useLiveSocialEvents';
import { useSocialRelays, useVisible } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { LETTER, letterTo, onLetterOpened, openedKey, openedLetters, readLetter } from '@/lib/social/letters';

/** Letters to and from this account, newest first, still sealed. */
export function useLetters() {
  const { user } = useCurrentUser();
  const me = user?.pubkey;
  const social = useSocialRelays(true);
  const relays = useMemo(() => uniqueRelays([...social, 'wss://relay.ditto.pub/']), [social]);
  const live = useLiveSocialEvents(relays, me ? [{ kinds: [LETTER], '#p': [me], limit: 100 }, { kinds: [LETTER], authors: [me], limit: 100 }] : [], 300);
  const letters = useMemo(() => live.events.filter((event) => event.kind === LETTER && !!letterTo(event)), [live.events]);
  const events = useVisible(useUndeleted(letters, relays));
  const key = useSyncExternalStore(onLetterOpened, openedKey);
  return useMemo(() => {
    const opened = new Set(key ? openedLetters() : []);
    const received = events.filter((event) => letterTo(event) === me);
    return { received, sent: events.filter((event) => event.pubkey === me), unread: received.filter((event) => event.pubkey !== me && !opened.has(event.id)), isLoading: live.isLoading };
  }, [events, me, key, live.isLoading]);
}

/** One letter, opened with the account's own key. */
export function useOpenLetter(event: NostrEvent, enabled: boolean) {
  const { user } = useCurrentUser();
  const other = event.pubkey === user?.pubkey ? letterTo(event) : event.pubkey;
  return useQuery({
    queryKey: ['letter', event.id, user?.pubkey], enabled: enabled && !!user && !!other, staleTime: Infinity, gcTime: 5 * 60_000, retry: false,
    queryFn: async () => {
      if (!user?.signer.nip44) throw new Error(t('Your signer cannot open letters.'));
      const letter = readLetter(await user.signer.nip44.decrypt(other!, event.content));
      if (!letter) throw new Error(t('This letter is empty.'));
      return letter;
    },
  });
}
