import { AudioLines, Award, Bell, Bookmark, BookOpen, CalendarDays, ChartColumn, Compass, HeartHandshake, Home, Images, LibraryBig, List, type LucideIcon, MessageCircle, MessagesSquare, Package, Palette, Radio, Settings, Sticker, Store, Sun, User, Users, UsersRound, Video, Wallet } from 'lucide-react';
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
}

/** Destinations shared by the desktop social rail and the More directory. */
export function useSocialNav(): SocialNavItem[] {
  const { user } = useCurrentUser();
  const { totalUnread } = useDM();
  const unseen = useUnseenNotifications();
  const newBadges = usePersonBadges(user?.pubkey).pending.length;

  const items: SocialNavItem[] = [
    { to: '/social', label: t('Home'), icon: Home },
    ...(user ? [{ to: '/social/today', label: t('Today'), icon: Sun }] : []),
    { to: '/social/reads', label: t('Reads'), icon: BookOpen },
    { to: '/social/explore', label: t('Explore'), icon: Compass },
    { to: '/social/people', label: t('People'), icon: Users },
    { to: '/social/packs', label: t('Follow packs'), icon: Package },
    { to: '/social/communities', label: t('Communities'), icon: UsersRound },
    { to: '/social/groups', label: t('Groups'), icon: MessagesSquare },
    { to: '/social/media', label: t('Media'), icon: Images },
    { to: '/social/live', label: t('Live'), icon: Radio },
    { to: '/social/rooms', label: t('Audio rooms'), icon: AudioLines },
    { to: '/social/events', label: t('Events'), icon: CalendarDays },
    { to: '/social/market', label: t('Market'), icon: Store },
    { to: '/social/library', label: t('Library'), icon: LibraryBig },
    ...(user ? [{ to: '/social/notifications', label: t('Notifications'), icon: Bell, badge: unseen }] : []),
    ...(user ? [{ to: '/social/bookmarks', label: t('Bookmarks'), icon: Bookmark }] : []),
    ...(user ? [{ to: '/social/lists', label: t('Lists'), icon: List }] : []),
    ...(user ? [{ to: '/social/badges', label: t('Badges'), icon: Award, badge: newBadges }] : []),
    ...(user ? [{ to: '/social/insights', label: t('Insights'), icon: ChartColumn }] : []),
    ...(user ? [{ to: '/social/subscriptions', label: t('Subscriptions'), icon: HeartHandshake }] : []),
    { to: '/', href: sectionHref('messenger'), label: t('Messages'), icon: MessageCircle, badge: user ? totalUnread : undefined },
    { to: '/meeting', label: t('Meeting'), icon: Video },
    { to: '/wallet', label: t('Wallet'), icon: Wallet },
    { to: '/social/themes', label: t('Looks'), icon: Palette },
    { to: '/social/emojis', label: t('Emoji packs'), icon: Sticker },
    ...(user ? [{ to: `/${nip19.npubEncode(user.pubkey)}`, label: t('Profile'), icon: User }] : []),
    { to: '/settings', label: t('Settings'), icon: Settings },
  ];
  return items.map((item) => (item.to.startsWith('/social') ? { ...item, href: keptPageHref(item.to) } : item));
}
