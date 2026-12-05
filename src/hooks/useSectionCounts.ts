import { usePersonBadges } from '@/hooks/useBadges';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useUnseenNotifications } from '@/hooks/useSocialSeen';

/** What is waiting in the other sections: unread messages, and social activity with new badges. */
export function useSectionCounts(): { messenger: number; social: number } {
  const { user } = useCurrentUser();
  const { totalUnread } = useDM();
  const unseen = useUnseenNotifications();
  const newBadges = usePersonBadges(user?.pubkey).pending.length;
  return { messenger: user ? totalUnread : 0, social: user ? unseen + newBadges : 0 };
}
