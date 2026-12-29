import { useMemo } from 'react';

import { useMutedTerms } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useRecentNotes } from '@/hooks/useSocial';
import { useSuggestedFollows } from '@/hooks/useSuggestedFollows';
import { contentWarning, topicActivity, trendingTopics } from '@/lib/social/notes';

/** How far back the trending hashtags look. */
const HOURS = 12;

/** The hashtags most people are posting with right now. */
export function useTrendingTopics() {
  const recent = useRecentNotes(true, HOURS);
  const { hashtags: muted } = useMutedTerms();
  return useMemo(
    () => trendingTopics(recent.events.filter(event => !contentWarning(event))).filter(item => !muted.includes(item.topic) && item.people >= 2).slice(0, 5)
      .map(item => ({ ...item, activity: topicActivity(recent.events, item.topic, 8) })),
    [recent.events, muted],
  );
}

/** Whether the side column has anything to suggest: people to follow or trending topics. */
export function useHasDiscover(): boolean {
  const { user } = useCurrentUser();
  const { people } = useSuggestedFollows();
  const topics = useTrendingTopics();
  return (!!user && people.length > 0) || topics.length > 0;
}
