import { AudioLines, Award, Bell, Bookmark, BookOpen, CalendarDays, ChartColumn, Compass, HeartHandshake, Home, Images, List, type LucideIcon, MessageCircle, MessagesSquare, Package, Radio, Settings, Sticker, Store, User, Users, UsersRound, Video, Wallet } from 'lucide-react';
import { nip19 } from 'nostr-tools';

import { usePersonBadges } from '@/hooks/useBadges';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useUnseenNotifications } from '@/hooks/useSocialSeen';
import { t } from '@/lib/i18n';
import { keptPageHref, sectionHref } from '@/lib/keptPages';

export interface SocialNavItem {
  /** The page, for marking the current one. */
  to: string;
  /** Where the link goes: the page as it was left, when it differs from `to`. */
  href?: string;
  label: string;
  icon: LucideIcon;
  badge?: number;
  /** Listed on the More page instead of the phone bar. */
  inMore?: boolean;
}

/** The page that lists everything the phone bar has no room for. */
export const MORE_PATH = '/social/more';

/**
 * Every page the social section links to, in order: the rail shows them all, the phone bar
 * the ones without `inMore`, and the More page the rest.
 */
export function useSocialNav(): SocialNavItem[] {
  const { user } = useCurrentUser();
  const { totalUnread } = useDM();
  const unseen = useUnseenNotifications();
  const newBadges = usePersonBadges(user?.pubkey).pending.length;

  const items: SocialNavItem[] = [
    { to: '/social', label: t('Home'), icon: Home },
    { to: '/social/reads', label: t('Reads'), icon: BookOpen },
    { to: '/social/explore', label: t('Explore'), icon: Compass },
    { to: '/social/people', label: t('People'), icon: Users, inMore: true },
    { to: '/social/packs', label: t('Follow packs'), icon: Package, inMore: true },
    { to: '/social/communities', label: t('Communities'), icon: UsersRound, inMore: true },
    { to: '/social/groups', label: t('Groups'), icon: MessagesSquare, inMore: true },
    { to: '/social/media', label: t('Media'), icon: Images, inMore: true },
    { to: '/social/live', label: t('Live'), icon: Radio, inMore: true },
    { to: '/social/rooms', label: t('Audio rooms'), icon: AudioLines, inMore: true },
    { to: '/social/events', label: t('Events'), icon: CalendarDays, inMore: true },
    { to: '/social/market', label: t('Market'), icon: Store, inMore: true },
    ...(user ? [{ to: '/social/notifications', label: t('Notifications'), icon: Bell, badge: unseen, inMore: true }] : []),
    ...(user ? [{ to: '/social/bookmarks', label: t('Bookmarks'), icon: Bookmark, inMore: true }] : []),
    ...(user ? [{ to: '/social/lists', label: t('Lists'), icon: List, inMore: true }] : []),
    ...(user ? [{ to: '/social/badges', label: t('Badges'), icon: Award, badge: newBadges, inMore: true }] : []),
    ...(user ? [{ to: '/social/insights', label: t('Insights'), icon: ChartColumn, inMore: true }] : []),
    ...(user ? [{ to: '/social/subscriptions', label: t('Subscriptions'), icon: HeartHandshake, inMore: true }] : []),
    { to: '/', href: sectionHref('messenger'), label: t('Messages'), icon: MessageCircle, badge: user ? totalUnread : undefined },
    { to: '/meeting', label: t('Meeting'), icon: Video, inMore: true },
    { to: '/wallet', label: t('Wallet'), icon: Wallet, inMore: true },
    { to: '/social/emojis', label: t('Emoji packs'), icon: Sticker, inMore: true },
    ...(user ? [{ to: `/${nip19.npubEncode(user.pubkey)}`, label: t('Profile'), icon: User, inMore: true }] : []),
    { to: '/settings', label: t('Settings'), icon: Settings, inMore: true },
  ];
  return items.map((item) => (item.to.startsWith('/social') ? { ...item, href: keptPageHref(item.to) } : item));
}
