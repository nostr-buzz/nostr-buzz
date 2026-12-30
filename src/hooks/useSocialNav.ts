import { AudioLines, Award, Bell, Bookmark, BookOpen, Box, CalendarDays, ChartColumn, Compass, FileText, HeartHandshake, Home, Images, LibraryBig, LifeBuoy, List, type LucideIcon, Mail, MessageCircle, MessagesSquare, MessageSquare, Music, Music4, Package, Palette, Radio, Search, Settings, Sticker, Store, Sun, User, Users, UsersRound, Video, Wallet } from 'lucide-react';

import { useChatSettings } from '@/hooks/useChatSettings';
import { usePersonBadges } from '@/hooks/useBadges';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useUnseenNotifications } from '@/hooks/useSocialSeen';
import { t } from '@/lib/i18n';
import { keptPageHref, sectionHref } from '@/lib/keptPages';
import { isPersonPath, useProfilePath } from '@/lib/profilePath';
import { ARTICLE_KIND } from '@/lib/social/articles';
import { isLibraryKind, MUSIC_TRACK, PLAYLIST } from '@/lib/social/library';
import { OBJECT_3D } from '@/lib/social/object3d';
import { OCARINA } from '@/lib/social/ocarina';

export interface SocialNavItem {
  /** A post the person put here, by its short name (lib/social/navPins). */
  pin?: string;
  /** The page, for marking the current one. */
  to: string;
  /** Where the link goes: the page as it was left, when it differs from `to`. */
  href?: string;
  label: string;
  icon: LucideIcon;
  badge?: number;
}

/** What the page is called in the saved order. The profile's own path holds the account, so it has a name instead. */
export const navKey = ({ to, pin }: Pick<SocialNavItem, 'to' | 'pin'>): string => pin ? `pin-${pin}` : isPersonPath(to) ? 'profile' : to;

/** Pages taken out of the side menu. Home always stays. */
export const hiddenPages = (navHidden: string): ReadonlySet<string> => new Set(navHidden.split(',').filter((key) => key && key !== '/social'));

/** The person's own order first; pages they never placed follow in the usual one. */
function inOrder(items: SocialNavItem[], navOrder: string): SocialNavItem[] {
  if (!navOrder) return items;
  const place = new Map(navOrder.split(',').map((key, index) => [key, index]));
  // A post just put here shows at once, under Home, and not below everything else.
  const at = (item: SocialNavItem) => place.get(navKey(item)) ?? (item.pin ? (place.get('/social') ?? 0) + 0.5 : place.size);
  return [...items].sort((a, b) => at(a) - at(b));
}

const PIN_ICONS: Record<number, LucideIcon> = { [ARTICLE_KIND]: FileText, [OCARINA]: Music4, [MUSIC_TRACK]: Music, [PLAYLIST]: Music, [OBJECT_3D]: Box, 20: Images, 21: Video, 22: Video };
const pinIcon = (kind: number): LucideIcon => PIN_ICONS[kind] ?? (isLibraryKind(kind) ? LibraryBig : MessageSquare);

/** Destinations shared by the desktop social rail and the More directory. */
export function useSocialNav(): SocialNavItem[] {
  const { user } = useCurrentUser();
  const { totalUnread } = useDM();
  const unseen = useUnseenNotifications();
  const { settings: { navOrder, navPins } } = useChatSettings();
  const newBadges = usePersonBadges(user?.pubkey).pending.length;

  const profile = useProfilePath(user?.pubkey ?? '');

  const items: SocialNavItem[] = [
    { to: '/social', label: t('Home'), icon: Home },
    ...navPins.map(({ id, path, label, kind }) => ({ to: path, label, icon: pinIcon(kind), pin: id })),
    ...(user ? [{ to: '/social/today', label: t('Today'), icon: Sun }] : []),
    { to: '/social/reads', label: t('Reads'), icon: BookOpen },
    { to: '/social/explore', label: t('Explore'), icon: Compass },
    { to: '/social/people', label: t('People'), icon: Users },
    { to: '/social/packs', label: t('Follow packs'), icon: Package },
    { to: '/social/communities', label: t('Communities'), icon: UsersRound },
    { to: '/social/groups', label: t('Groups'), icon: MessagesSquare },
    { to: '/social/media', label: t('Media'), icon: Images },
    { to: '/social/music', label: t('Music'), icon: Music },
    { to: '/social/live', label: t('Live'), icon: Radio },
    { to: '/social/rooms', label: t('Audio rooms'), icon: AudioLines },
    { to: '/social/events', label: t('Events'), icon: CalendarDays },
    { to: '/social/market', label: t('Market'), icon: Store },
    { to: '/social/library', label: t('Library'), icon: LibraryBig },
    { to: '/social/about', label: t('Look it up'), icon: Search },
    ...(user ? [{ to: '/social/letters', label: t('Letters'), icon: Mail }] : []),
    ...(user ? [{ to: '/social/notifications', label: t('Notifications'), icon: Bell, badge: unseen }] : []),
    ...(user ? [{ to: '/social/bookmarks', label: t('Bookmarks'), icon: Bookmark }] : []),
    ...(user ? [{ to: '/social/lists', label: t('Lists'), icon: List }] : []),
    ...(user ? [{ to: '/social/badges', label: t('Badges'), icon: Award, badge: newBadges }] : []),
    ...(user ? [{ to: '/social/insights', label: t('Insights'), icon: ChartColumn }] : []),
    ...(user ? [{ to: '/social/subscriptions', label: t('Subscriptions'), icon: HeartHandshake }] : []),
    { to: '/', href: sectionHref('messenger'), label: t('Chats'), icon: MessageCircle, badge: user ? totalUnread : undefined },
    { to: '/meeting', label: t('Meeting'), icon: Video },
    { to: '/wallet', label: t('Wallet'), icon: Wallet },
    { to: '/social/themes', label: t('Looks'), icon: Palette },
    { to: '/social/emojis', label: t('Emoji packs'), icon: Sticker },
    ...(user ? [{ to: profile, label: t('Profile'), icon: User }] : []),
    { to: '/social/help', label: t('Help'), icon: LifeBuoy },
    { to: '/settings', label: t('Settings'), icon: Settings },
  ];
  return inOrder(items, navOrder).map((item) => (item.to.startsWith('/social') ? { ...item, href: keptPageHref(item.to) } : item));
}
