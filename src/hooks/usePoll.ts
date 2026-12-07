import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useSocialRelays } from '@/hooks/useSocial';
import { uniqueRelays } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { type Poll, POLL_RESPONSE, pollEnded, tallyPoll } from '@/lib/social/polls';
import { queryRelays } from '@/lib/social/queryRelays';

const votesKey = (id: string) => ['social', 'poll-votes', id] as const;

/** Where a poll's answers are: the relays it names first, then the usual ones. */
function useVoteRelays(poll: Poll | null): string[] {
  const social = useSocialRelays(true);
  return useMemo(() => uniqueRelays([...(poll?.relays ?? []), ...social]).slice(0, 8), [poll?.relays, social]);
}

/** Answers so far, counted one per person. */
export function usePollVotes(poll: Poll | null) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const blocked = useBlockedSet();
  const relays = useVoteRelays(poll);
  const ended = poll ? pollEnded(poll) : false;
  const query = useQuery({
    queryKey: votesKey(poll?.id ?? ''),
    enabled: !!poll,
    // An ended poll doesn't change; an open one is checked again now and then.
    staleTime: ended ? Infinity : 30_000,
    refetchInterval: ended ? false : 60_000,
    queryFn: async ({ signal }) => {
      if (!poll) return [];
      return queryRelays(nostr, relays, [{ kinds: [POLL_RESPONSE], '#e': [poll.id], limit: 1000, ...(poll.endsAt ? { until: poll.endsAt } : {}) }], signal);
    },
  });
  const tally = useMemo(() => poll ? tallyPoll(poll, query.data ?? [], user?.pubkey, blocked) : undefined, [poll, query.data, user?.pubkey, blocked]);
  return { ...query, tally };
}

/** Answer a poll. The answer counts at once; it goes to the relays the poll asked for. */
export function useVote(poll: Poll | null) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const relays = useVoteRelays(poll);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (choices: string[]): Promise<NostrEvent> => {
      if (!user) throw new Error(t('You need to be logged in.'));
      if (!poll || !choices.length) throw new Error(t('Choose an option.'));
      if (pollEnded(poll)) throw new Error(t('This poll has ended.'));
      const event = await user.signer.signEvent({
        kind: POLL_RESPONSE,
        content: '',
        tags: [['e', poll.id], ...choices.map(id => ['response', id])],
        created_at: Math.floor(Date.now() / 1000),
      });
      const targets = uniqueRelays([...relays, ...config.relayMetadata.relays.filter(relay => relay.write).map(relay => relay.url)]);
      await nostr.event(event, { relays: targets, signal: AbortSignal.timeout(8000) });
      return event;
    },
    onSuccess: (event) => {
      if (!poll) return;
      queryClient.setQueryData<NostrEvent[]>(votesKey(poll.id), (old = []) => [...old, event]);
    },
  });
}
