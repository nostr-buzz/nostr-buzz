import { Feather, Library, SlidersHorizontal } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Children, createContext, type ReactNode, Suspense, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useLocation, useMatch } from 'react-router-dom';

import { HeaderSearchButton } from '@/components/HeaderSearchButton';
import { PageHeader } from '@/components/PageHeader';
import { Highlight, HighlightItem } from '@animate-ui/react/primitives/effects/highlight';

import { AccountMenu } from '@/components/auth/AccountMenu';
import { LoginArea } from '@/components/auth/LoginArea';
import { KeptOutlet } from '@/components/KeepAlive';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { ComposeDialog } from '@/components/social/PostComposer';
import { SocialSidebar } from '@/components/social/SocialSidebar';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { hiddenPages, navKey, type SocialNavItem, useSocialNav } from '@/hooks/useSocialNav';
import { pathKey, scrollPageToTop } from '@/lib/keptPages';
import { BADGE_DEFINITION } from '@/lib/social/badges';
import { DATE_EVENT, TIME_EVENT } from '@/lib/social/calendar';
import { LISTING } from '@/lib/social/market';
import { NEW_POST_EVENT } from '@/lib/shortcuts';
import { focusHomeComposer } from '@/lib/social/homeComposer';
import { LIVE_EVENT } from '@/lib/social/live';
import { SHORT_VIDEO_ADDRESSABLE, VIDEO_ADDRESSABLE } from '@/lib/social/media';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
import { lazy } from '@/lib/lazy';

const NavDialog = lazy(() => import('@/components/social/NavDialog'));

const MobileComposeContext = createContext<ReactNode>(null);

/** Social pages kept mounted when the reader moves on. The article editor and Wrapped start fresh. */
const keepSocialPage = (path: string) => path !== '/social/reads/write' && path !== '/social/wrapped';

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

function SocialNavLink({ item, active, here }: { item: SocialNavItem; active: boolean; here: boolean }) {
  return (
    <Link
      to={item.href ?? item.to}
      onClick={(event) => {
        if (!here || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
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
      <span className="relative shrink-0">
        <item.icon aria-hidden="true" className={cn('size-6', active && 'stroke-[2.5]')} />
        <Badge count={item.badge} />
      </span>
      <span dir="auto" className="hidden min-w-0 flex-1 text-start xl:line-clamp-1">{item.label}</span>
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

/** `aside` takes the place of the usual side column on wide screens. */
export function SocialLayout({ children, aside }: { children?: ReactNode; aside?: ReactNode }) {
  const { user } = useCurrentUser();
  const wide = useSyncExternalStore(watchRightColumn, hasRightColumn, () => false);
  // Phones never show the rail: leaving it out spares its menus every render and every switch.
  const showRail = useSyncExternalStore(rail.watch, rail.matches, () => true);
  const hidden = hiddenPages(useChatSettings().settings.navHidden);
  const items = useSocialNav().filter((item) => !hidden.has(navKey(item)));
  const [arranging, setArranging] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const { pathname } = useLocation();
  const readsIndex = !!useMatch('/social/reads');
  const writing = !!useMatch('/social/reads/write');
  const identifier = useMatch('/:nip19')?.params.nip19;
  const kind = identifier?.startsWith('naddr1') ? addressKind(identifier) : undefined;
  const readingArticle = kind === 30023;
  const activePath = kind === 30030 ? '/social/emojis' : kind === BADGE_DEFINITION ? '/social/badges' : kind === LIVE_EVENT ? '/social/live' : kind === VIDEO_ADDRESSABLE || kind === SHORT_VIDEO_ADDRESSABLE ? '/social/media' : kind === DATE_EVENT || kind === TIME_EVENT ? '/social/events' : kind === LISTING ? '/social/market' : readsIndex || writing || readingArticle ? '/social/reads'
    : /^\/social\/(?:groups\/|chats(?:\/|$))/.test(pathname) ? '/social/groups' : pathname.startsWith('/social/music/') ? '/social/music' : pathname.replace(/\/$/, '') || '/';

  useEffect(() => {
    if (writing) document.getElementById('article-title')?.focus({ preventScroll: true });
  }, [writing, user?.pubkey]);

  // On a short screen the current link can sit below the fold: scroll it clear of the edge fade.
  const navList = useRef<HTMLElement>(null);
  const content = useRef<HTMLElement>(null);
  useEffect(() => {
    const list = navList.current;
    const current = list?.querySelector('[aria-current="page"]');
    if (!list || !current) return;
    const box = list.getBoundingClientRect();
    const link = current.getBoundingClientRect();
    if (link.top < box.top + 24) list.scrollTop -= box.top + 24 - link.top;
    else if (link.bottom > box.bottom - 24) list.scrollTop += link.bottom - (box.bottom - 24);
  }, [activePath, showRail]);

  // The page the reader is on, so tapping its own link scrolls it to the top instead.
  const here = pathKey(pathname);

  const newPost = () => {
    if (!focusHomeComposer()) setComposeOpen(true);
  };
  // The N key, from anywhere in Hive.
  const canPost = !!user;
  useEffect(() => {
    if (!canPost) return;
    const onNewPost = (event: Event) => {
      event.preventDefault();
      if (!focusHomeComposer()) setComposeOpen(true);
    };
    window.addEventListener(NEW_POST_EVENT, onNewPost);
    return () => window.removeEventListener(NEW_POST_EVENT, onNewPost);
  }, [canPost]);

  const composeAction = (mobile: boolean) => {
    if (writing || (mobile && readsIndex) || (!user && !readingArticle)) return null;
    const label = readsIndex ? t('My articles') : readingArticle ? t('Write article') : t('New post');
    const Icon = readsIndex ? Library : Feather;
    const className = cn(
      'rounded-full font-semibold motion-reduce:transition-none',
      mobile
        ? 'size-11 shrink-0 p-0 has-[>svg]:px-0 md:hidden'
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
    <div className="look-through safe-sides min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex max-w-7xl justify-center">
        {/* The logo, the post button and the account stay put; only the links between them scroll. */}
        {showRail && <aside aria-label={t('Hive sidebar')} className="look-panel sticky top-[env(safe-area-inset-top)] hidden h-[calc(100dvh-env(safe-area-inset-top)-var(--safe-bottom))] w-20 shrink-0 self-start flex-col py-4 md:flex xl:w-60">
          <button type="button" onClick={() => content.current?.focus({ preventScroll: true })}
            className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:start-2 focus-visible:top-2 focus-visible:z-20 focus-visible:w-max focus-visible:rounded-xl focus-visible:bg-background focus-visible:px-4 focus-visible:py-3 focus-visible:ring-2 focus-visible:ring-ring">
            {t('Skip to content')}
          </button>
          <AppSwitcher current="social" compactBelow="xl" className="mx-3 mb-4 min-h-11 shrink-0 justify-center rounded-xl xl:mx-4 xl:self-start" />
          <ScrollArea asChild className="overlay-rail flex-1">
            <nav ref={navList} aria-label={t('Hive')} className="scroll-fade-y overscroll-y-contain px-3 xl:px-4">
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
              <button type="button" aria-label={t('Arrange menu')} title={t('Arrange menu')} onClick={() => setArranging(true)}
                className="mt-1 flex min-h-11 w-full items-center justify-center gap-3 rounded-xl px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors xl:justify-start">
                <SlidersHorizontal aria-hidden="true" className="size-5 xl:mx-0.5" />
                <span className="hidden xl:inline">{t('Arrange')}</span>
              </button>
            </nav>
          </ScrollArea>
          <div className="flex shrink-0 flex-col gap-4 px-3 pt-4 xl:px-4">
            {composeAction(false)}
            <div className="border-t pt-3">
              {user ? <AccountMenu placement="sidebar-footer" /> : <LoginArea className="w-full [&_button]:px-3" />}
            </div>
          </div>
        </aside>}

        <main ref={content} tabIndex={-1} className="social-viewport min-h-dvh w-full min-w-0 max-w-2xl bg-card text-card-foreground sm:border-x">
          <MobileComposeContext value={showRail ? null : composeAction(true)}>
            {children ?? <KeptOutlet keep={keepSocialPage} />}
          </MobileComposeContext>
          {/* On a phone the home feed keeps a post button under the thumb, however far it has scrolled. */}
          {!showRail && canPost && here === '/social' && (
            <div className="pointer-events-none sticky bottom-4 z-20 flex h-0 justify-end pe-4">
              <Button type="button" aria-label={t('New post')} title={t('New post')} onClick={() => setComposeOpen(true)}
                className="pointer-events-auto size-14 -translate-y-full rounded-full p-0 shadow-lg shadow-black/20 has-[>svg]:px-0 active:scale-95 motion-safe:transition-transform">
                <Feather aria-hidden="true" className="size-6" />
              </Button>
            </div>
          )}
        </main>
        {wide && (aside ?? <SocialSidebar />)}
      </div>

      {arranging && <Suspense fallback={null}><NavDialog onOpenChange={setArranging} /></Suspense>}
      <ComposeDialog open={composeOpen} onOpenChange={setComposeOpen} />
    </div>
  );
}

export function SocialHeader({ children, className, ownAction = false }: {
  children: ReactNode; className?: string;
  /** The page has its own main button in the bar, so the post button steps aside on phones: one main button per bar, as on Reads. */
  ownAction?: boolean;
}) {
  const compose = useContext(MobileComposeContext);
  const [toolbar, ...below] = Children.toArray(children);
  return (
    <PageHeader className={cn('sticky top-0 z-20 border-b bg-card/95 pt-[env(safe-area-inset-top)] text-card-foreground backdrop-blur-md', className)}>
      <div className="flex items-center gap-2 pe-2">
        <div className="min-w-0 flex-1">{toolbar}</div>
        <HeaderSearchButton className="hidden md:inline-flex" />
        {!ownAction && compose}
      </div>
      {below}
    </PageHeader>
  );
}
