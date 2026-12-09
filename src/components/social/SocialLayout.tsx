import { Ellipsis, Feather, Library } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Children, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useLocation, useMatch } from 'react-router-dom';

import { AccountMenu } from '@/components/auth/AccountMenu';
import { LoginArea } from '@/components/auth/LoginArea';
import { KeptOutlet } from '@/components/KeepAlive';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { ComposeDialog } from '@/components/social/PostComposer';
import { type BottomNavItem, SocialBottomNav } from '@/components/social/SocialBottomNav';
import { MobileSupporters, SocialSidebar } from '@/components/social/SocialSidebar';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { MORE_PATH, type SocialNavItem, useSocialNav } from '@/hooks/useSocialNav';
import { pathKey, scrollPageToTop } from '@/lib/keptPages';
import { BADGE_DEFINITION } from '@/lib/social/badges';
import { DATE_EVENT, TIME_EVENT } from '@/lib/social/calendar';
import { LISTING } from '@/lib/social/market';
import { focusHomeComposer } from '@/lib/social/homeComposer';
import { LIVE_EVENT } from '@/lib/social/live';
import { SHORT_VIDEO_ADDRESSABLE, VIDEO_ADDRESSABLE } from '@/lib/social/media';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';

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

/**
 * Moves a highlight under the current link of a list (the one with aria-current="page") and
 * slides it there with CSS on later moves. With no current link it fades out.
 */
function useSlidingMark(list: RefObject<HTMLElement | null>, current: string, shown: boolean) {
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const box = list.current;
    const marker = mark.current;
    if (!box || !marker) return;
    const place = () => {
      const link = box.querySelector<HTMLElement>('[aria-current="page"]');
      marker.style.opacity = link ? '1' : '0';
      if (!link) return;
      marker.style.translate = `0 ${link.offsetTop}px`;
      marker.style.height = `${link.offsetHeight}px`;
    };
    place();
    // The first placement just appears; moves after it slide.
    const frame = requestAnimationFrame(() => marker.setAttribute('data-ready', ''));
    // Links change size with the rail (icons only, or with labels) and the font.
    const observer = new ResizeObserver(place);
    observer.observe(box);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [list, current, shown]);
  return mark;
}

function SocialNavLink({ item, active, here }: { item: SocialNavItem; active: boolean; here: boolean }) {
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
        'relative flex min-h-11 items-center justify-center gap-3 rounded-xl px-3 text-base focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring hover:bg-muted motion-safe:transition-colors xl:justify-start',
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
  const items = useSocialNav();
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
  const navMark = useSlidingMark(navList, activePath, showRail);

  // The phone bar has room for a few pages; More opens a page that lists the rest.
  const moreItems = items.filter((item) => item.inMore);
  const barItems: BottomNavItem[] = [
    ...items.filter((item) => !item.inMore),
    // More counts everything new on its page (notifications and new badges).
    { to: MORE_PATH, label: t('More'), icon: Ellipsis, badge: moreItems.reduce((total, item) => total + (item.badge ?? 0), 0) },
  ];
  // More stays marked on every page reached from it.
  const barPath = moreItems.some((item) => item.to === activePath) ? MORE_PATH : activePath;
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
              <div className="relative flex flex-col gap-1">
                {/* One highlight that slides to the current section, in place of a background per link. */}
                <span ref={navMark} aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 rounded-xl bg-accent opacity-0 data-ready:motion-safe:transition-[translate,height,opacity] data-ready:motion-safe:duration-300 data-ready:motion-safe:ease-out" />
                {items.map((item) => (
                  <SocialNavLink key={item.to} item={item} active={item.to === activePath} here={item.to === here} />
                ))}
              </div>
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

      <SocialBottomNav items={barItems} activePath={barPath} accessory={composeAction(true)} />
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
