import { Award, Bell, Bookmark, BookOpen, CalendarDays, Compass, Store, Feather, Home, Images, Library, List, MessageCircle, MessagesSquare, Package, Radio, Settings, Sticker, User, Users, UsersRound, Video, Wallet } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Children, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useLocation, useMatch } from 'react-router-dom';

import { Highlight, HighlightItem } from '@animate-ui/react/primitives/effects/highlight';

import { AccountMenu } from '@/components/auth/AccountMenu';
import { LoginArea } from '@/components/auth/LoginArea';
import { KeptOutlet } from '@/components/KeepAlive';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { ComposeDialog } from '@/components/social/PostComposer';
import { SocialBottomNav } from '@/components/social/SocialBottomNav';
import { MobileSupporters, SocialSidebar } from '@/components/social/SocialSidebar';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { usePersonBadges } from '@/hooks/useBadges';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useUnseenNotifications } from '@/hooks/useSocialSeen';
import { keptPageHref, pathKey, scrollPageToTop, sectionHref } from '@/lib/keptPages';
import { BADGE_DEFINITION } from '@/lib/social/badges';
import { DATE_EVENT, TIME_EVENT } from '@/lib/social/calendar';
import { LISTING } from '@/lib/social/market';
import { focusHomeComposer } from '@/lib/social/homeComposer';
import { LIVE_EVENT } from '@/lib/social/live';
import { SHORT_VIDEO_ADDRESSABLE, VIDEO_ADDRESSABLE } from '@/lib/social/media';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
interface NavItem {
  /** The page, for marking the current one. */
  to: string;
  /** Where the link goes: the page as it was left, when it differs from `to`. */
  href?: string;
  label: string;
  icon: typeof Home;
  badge?: number;
  inMore?: boolean;
}

/** Social pages kept mounted when the reader moves on. The article editor starts fresh. */
const keepSocialPage = (path: string) => path !== '/social/reads/write';

function addressKind(identifier: string): number | undefined {
  try {
    const decoded = nip19.decode(identifier);
    return decoded.type === 'naddr' ? decoded.data.kind : undefined;
  } catch {
    return undefined;
  }
}

function Badge({ count }: { count?: number }) {
  if (!count) return null;
  return (
    <span aria-hidden="true" className="absolute -end-2 -top-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-bold text-primary-foreground ring-2 ring-background">
      {count > 99 ? '99+' : count}
    </span>
  );
}

function SocialNavLink({ item, active, here }: { item: NavItem; active: boolean; here: boolean }) {
  return (
    <Link
      to={item.href ?? item.to}
      onClick={(event) => {
        if (!here) return;
        event.preventDefault();
        scrollPageToTop();
      }}
      aria-current={active ? 'page' : undefined}
      aria-label={item.badge ? tf('{label} ({n} new)', { label: item.label, n: item.badge }) : item.label}
      title={item.label}
      className={cn(
        'flex min-h-11 items-center justify-center gap-3 rounded-xl px-3 text-base focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring hover:bg-muted motion-safe:transition-colors xl:justify-start',
        // The sliding highlight behind the links marks the current one.
        active ? 'font-semibold text-accent-foreground hover:bg-transparent' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      <span className="relative">
        <item.icon aria-hidden="true" className={cn('size-6', active && 'stroke-[2.5]')} />
        <Badge count={item.badge} />
      </span>
      <span className="hidden xl:inline">{item.label}</span>
    </Link>
  );
}

/** A store for one media query, for `useSyncExternalStore`. */
function mediaStore(query: string) {
  return {
    matches: () => window.matchMedia(query).matches,
    watch: (notify: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', notify);
      return () => media.removeEventListener('change', notify);
    },
  };
}

/** From this width the page has the navigation rail on its start side (phones use the bar). */
const rail = mediaStore('(min-width: 48rem)');

const sidebarWidth = '(min-width: 64rem)';
const hasRightColumn = () => window.matchMedia(sidebarWidth).matches;
function watchRightColumn(notify: () => void) {
  const media = window.matchMedia(sidebarWidth);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}

export function SocialLayout({ children }: { children?: ReactNode }) {
  const { user } = useCurrentUser();
  const wide = useSyncExternalStore(watchRightColumn, hasRightColumn, () => false);
  // Phones never show the rail: leaving it out spares its menus every render and every switch.
  const showRail = useSyncExternalStore(rail.watch, rail.matches, () => true);
  const { totalUnread } = useDM();
  const unseen = useUnseenNotifications();
  const newBadges = usePersonBadges(user?.pubkey).pending.length;
  const [composeOpen, setComposeOpen] = useState(false);
  const { pathname } = useLocation();
  const readsIndex = !!useMatch('/social/reads');
  const writing = !!useMatch('/social/reads/write');
  const identifier = useMatch('/:nip19')?.params.nip19;
  const kind = identifier?.startsWith('naddr1') ? addressKind(identifier) : undefined;
  const readingArticle = kind === 30023;
  const activePath = kind === 30030 ? '/social/emojis' : kind === BADGE_DEFINITION ? '/social/badges' : kind === LIVE_EVENT ? '/social/live' : kind === VIDEO_ADDRESSABLE || kind === SHORT_VIDEO_ADDRESSABLE ? '/social/media' : kind === DATE_EVENT || kind === TIME_EVENT ? '/social/events' : kind === LISTING ? '/social/market' : readsIndex || writing || readingArticle ? '/social/reads'
    : pathname.startsWith('/social/groups/') ? '/social/groups' : pathname.replace(/\/$/, '') || '/';

  useEffect(() => {
    if (writing) document.getElementById('article-title')?.focus({ preventScroll: true });
  }, [writing, user?.pubkey]);

  // On a short screen the current link can sit below the fold: scroll it clear of the edge fade.
  const navList = useRef<HTMLElement>(null);
  useEffect(() => {
    const list = navList.current;
    const current = list?.querySelector('[aria-current="page"]');
    if (!list || !current) return;
    const box = list.getBoundingClientRect();
    const link = current.getBoundingClientRect();
    if (link.top < box.top + 24) list.scrollTop -= box.top + 24 - link.top;
    else if (link.bottom > box.bottom - 24) list.scrollTop += link.bottom - (box.bottom - 24);
  }, [activePath]);

  const items: NavItem[] = [
    { to: '/social', label: t('Home'), icon: Home },
    { to: '/social/reads', label: t('Reads'), icon: BookOpen },
    { to: '/social/explore', label: t('Explore'), icon: Compass },
    { to: '/social/people', label: t('People'), icon: Users, inMore: true },
    { to: '/social/packs', label: t('Follow packs'), icon: Package, inMore: true },
    { to: '/social/communities', label: t('Communities'), icon: UsersRound, inMore: true },
    { to: '/social/groups', label: t('Groups'), icon: MessagesSquare, inMore: true },
    { to: '/social/media', label: t('Media'), icon: Images, inMore: true },
    { to: '/social/live', label: t('Live'), icon: Radio, inMore: true },
    { to: '/social/events', label: t('Events'), icon: CalendarDays, inMore: true },
    { to: '/social/market', label: t('Market'), icon: Store, inMore: true },
    ...(user ? [{ to: '/social/notifications', label: t('Notifications'), icon: Bell, badge: unseen, inMore: true }] : []),
    ...(user ? [{ to: '/social/bookmarks', label: t('Bookmarks'), icon: Bookmark, inMore: true }] : []),
    ...(user ? [{ to: '/social/lists', label: t('Lists'), icon: List, inMore: true }] : []),
    ...(user ? [{ to: '/social/badges', label: t('Badges'), icon: Award, badge: newBadges, inMore: true }] : []),
    { to: '/', href: sectionHref('messenger'), label: t('Messages'), icon: MessageCircle, badge: user ? totalUnread : undefined },
    { to: '/meeting', label: t('Meeting'), icon: Video, inMore: true },
    { to: '/wallet', label: t('Wallet'), icon: Wallet, inMore: true },
    { to: '/social/emojis', label: t('Emoji packs'), icon: Sticker, inMore: true },
    ...(user ? [
      { to: `/${nip19.npubEncode(user.pubkey)}`, label: t('Profile'), icon: User, inMore: true },
    ] : []),
    { to: '/settings', label: t('Settings'), icon: Settings, inMore: true },
  ].map((item) => (item.to.startsWith('/social') ? { ...item, href: keptPageHref(item.to) } : item));
  const moreItems = items.filter((item) => item.inMore);
  // The page the reader is on, so tapping its own link scrolls it to the top instead.
  const here = pathKey(pathname);

  const newPost = () => {
    if (!focusHomeComposer()) setComposeOpen(true);
  };

  const composeAction = (mobile: boolean) => {
    if (writing || (mobile && readsIndex) || (!user && !readingArticle)) return null;
    const label = readsIndex ? t('My articles') : readingArticle ? t('Write article') : t('New post');
    const Icon = readsIndex ? Library : Feather;
    const className = cn(
      'rounded-full font-semibold motion-reduce:transition-none',
      mobile
        ? 'shadow-lg md:hidden'
        : 'h-11 w-11 self-center xl:w-full',
    );
    const content = (
      <>
        <Icon aria-hidden="true" className="size-5" />
        <span className="hidden xl:inline">{label}</span>
      </>
    );
    return readsIndex || readingArticle ? (
      <Button asChild className={className}>
        <Link to={readsIndex ? '/social/reads?mine=1' : '/social/reads/write'} aria-label={label} title={label}>{content}</Link>
      </Button>
    ) : (
      <Button type="button" className={className} aria-label={label} title={label} onClick={newPost}>{content}</Button>
    );
  };

  return (
    <div className="safe-sides min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex max-w-7xl justify-center">
        {/* The logo, the post button and the account stay put; only the links between them scroll. */}
        {showRail && <aside aria-label={t('Social sidebar')} className="sticky top-[env(safe-area-inset-top)] hidden h-[calc(100dvh-env(safe-area-inset-top)-var(--safe-bottom))] w-20 shrink-0 self-start flex-col py-4 md:flex xl:w-60">
          <AppSwitcher current="social" collapsible className="mx-3 mb-4 min-h-11 shrink-0 justify-center xl:mx-4 xl:self-start" />
          <ScrollArea asChild className="overlay-rail flex-1">
            <nav ref={navList} aria-label={t('Social')} className="scroll-fade-y overscroll-y-contain px-3 xl:px-4">
              {/* One highlight that slides to the current section, in place of a background per link. */}
              <Highlight mode="parent" controlledItems hover={false} click={false}
                value={items.some((item) => item.to === activePath) ? activePath : null}
                className="rounded-xl bg-accent" containerClassName="flex flex-col gap-1">
                {items.map((item) => (
                  <HighlightItem key={item.to} value={item.to} className="relative z-10">
                    <SocialNavLink item={item} active={item.to === activePath} here={item.to === here} />
                  </HighlightItem>
                ))}
              </Highlight>
            </nav>
          </ScrollArea>
          <div className="flex shrink-0 flex-col gap-4 px-3 pt-4 xl:px-4">
            {composeAction(false)}
            <div className="border-t pt-3">
              {user ? <AccountMenu placement="sidebar-footer" /> : <LoginArea className="w-full [&_button]:px-3" />}
            </div>
          </div>
        </aside>}

        <main className="social-viewport min-h-dvh w-full min-w-0 max-w-2xl bg-card pb-[calc(5rem+var(--safe-bottom))] text-card-foreground sm:border-x md:pb-0">
          {children ?? <KeptOutlet keep={keepSocialPage} />}
        </main>
        {wide && <SocialSidebar />}
      </div>

      <SocialBottomNav items={items.filter((item) => !item.inMore)} moreItems={moreItems} activePath={activePath} unseen={unseen} accessory={composeAction(true)} />
      <ComposeDialog open={composeOpen} onOpenChange={setComposeOpen} />
    </div>
  );
}

export function SocialHeader({ children, className }: { children: ReactNode; className?: string }) {
  const wide = useSyncExternalStore(watchRightColumn, hasRightColumn, () => false);
  const [toolbar, ...below] = Children.toArray(children);
  return (
    <header className={cn('sticky top-0 z-10 border-b bg-card/95 pt-[env(safe-area-inset-top)] text-card-foreground backdrop-blur-md', className)}>
      <div className="flex items-center"><div className="min-w-0 flex-1">{toolbar}</div>{!wide && <MobileSupporters />}</div>
      {below}
    </header>
  );
}
