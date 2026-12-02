import { Bell, BookOpen, Compass, Ellipsis, Feather, Home, Library, MessageCircle, Settings, User, Users, Wallet } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useMatch } from 'react-router-dom';

import { AccountMenu } from '@/components/auth/AccountMenu';
import { LoginArea } from '@/components/auth/LoginArea';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { ComposeDialog } from '@/components/social/PostComposer';
import { SocialSidebar } from '@/components/social/SocialSidebar';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useUnseenNotifications } from '@/hooks/useSocialSeen';
import { cn } from '@/lib/utils';

interface NavItem {
  to: string;
  label: string;
  icon: typeof Home;
  badge?: number;
  inMore?: boolean;
}

function Badge({ count }: { count?: number }) {
  if (!count) return null;
  return (
    <span aria-hidden="true" className="absolute -end-2 -top-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-bold text-primary-foreground ring-2 ring-background">
      {count > 99 ? '99+' : count}
    </span>
  );
}

const mobileControl = 'flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] leading-4 font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring hover:bg-muted motion-safe:transition-colors';

function SocialNavLink({ item, active, mobile = false }: { item: NavItem; active: boolean; mobile?: boolean }) {
  return (
    <Link
      to={item.to}
      aria-current={active ? 'page' : undefined}
      aria-label={item.badge ? `${item.label} (${item.badge} new)` : item.label}
      title={item.label}
      className={cn(
        mobile ? mobileControl : 'flex min-h-11 items-center justify-center gap-3 rounded-xl px-3 text-base focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring hover:bg-muted motion-safe:transition-colors xl:justify-start',
        active ? 'bg-accent font-semibold text-accent-foreground' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      <span className="relative">
        <item.icon aria-hidden="true" className={cn(mobile ? 'size-5' : 'size-6', active && 'stroke-[2.5]')} />
        <Badge count={item.badge} />
      </span>
      <span className={mobile ? undefined : 'hidden xl:inline'}>{item.label}</span>
    </Link>
  );
}

export function SocialLayout({ children }: { children?: ReactNode }) {
  const { user } = useCurrentUser();
  const { totalUnread } = useDM();
  const unseen = useUnseenNotifications();
  const [composeOpen, setComposeOpen] = useState(false);
  const { pathname } = useLocation();
  const readsIndex = !!useMatch('/social/reads');
  const writing = !!useMatch('/social/reads/write');
  const identifier = useMatch('/:nip19')?.params.nip19;
  const readingArticle = !!identifier?.startsWith('naddr1');
  const activePath = readsIndex || writing || readingArticle ? '/social/reads' : pathname.replace(/\/$/, '') || '/';

  useEffect(() => {
    if (writing) document.getElementById('article-title')?.focus({ preventScroll: true });
  }, [writing, user?.pubkey]);

  const items: NavItem[] = [
    { to: '/social', label: 'Home', icon: Home },
    { to: '/social/reads', label: 'Reads', icon: BookOpen },
    { to: '/social/explore', label: 'Explore', icon: Compass },
    { to: '/social/people', label: 'People', icon: Users, inMore: true },
    ...(user ? [{ to: '/social/notifications', label: 'Notifications', icon: Bell, badge: unseen, inMore: true }] : []),
    { to: '/', label: 'Messages', icon: MessageCircle, badge: user ? totalUnread : undefined },
    { to: '/wallet', label: 'Wallet', icon: Wallet, inMore: true },
    ...(user ? [
      { to: `/${nip19.npubEncode(user.pubkey)}`, label: 'Profile', icon: User, inMore: true },
    ] : []),
    { to: '/settings', label: 'Settings', icon: Settings, inMore: true },
  ];
  const moreItems = items.filter((item) => item.inMore);

  const newPost = () => {
    const composer = document.getElementById('home-post-composer');
    if (composer) {
      composer.scrollIntoView({ block: 'start' });
      const editor = composer.querySelector('textarea');
      if (editor?.hidden) {
        // The composer's edit action restores the textarea and its focus.
        composer.querySelector<HTMLButtonElement>('button[aria-label="Edit text"]:enabled')?.click();
      } else {
        (editor && !editor.disabled ? editor : composer).focus({ preventScroll: true });
      }
    } else {
      setComposeOpen(true);
    }
  };

  const composeAction = (mobile: boolean) => {
    if (writing || (mobile && readsIndex) || (!user && !readingArticle)) return null;
    const label = readsIndex ? 'My articles' : readingArticle ? 'Write article' : 'New post';
    const Icon = readsIndex ? Library : Feather;
    const className = cn(
      'rounded-full font-semibold motion-reduce:transition-none',
      mobile
        ? 'fixed end-[calc(1rem+env(safe-area-inset-right))] bottom-[calc(4.75rem+var(--safe-bottom))] z-20 size-12 shadow-sm md:hidden'
        : 'mt-5 h-11 w-11 self-center xl:w-full',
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
        <ScrollArea asChild className="sticky top-[env(safe-area-inset-top)] hidden h-[calc(100dvh-env(safe-area-inset-top)-var(--safe-bottom))] w-20 shrink-0 self-start md:flex xl:w-52">
          <aside aria-label="Social sidebar" className="flex flex-col items-stretch overscroll-y-contain px-3 py-4 *:shrink-0 xl:px-4">
            <AppSwitcher current="social" collapsible className="mb-6 min-h-11 justify-center xl:self-start" />
            <nav aria-label="Social" className="flex flex-col gap-1">
              {items.map((item) => <SocialNavLink key={item.to} item={item} active={item.to === activePath} />)}
            </nav>
            {composeAction(false)}
            <div className="mt-auto pt-8">
              <div className="border-t pt-3">
                {user ? <AccountMenu placement="sidebar-footer" /> : <LoginArea className="w-full [&_button]:px-3" />}
              </div>
            </div>
          </aside>
        </ScrollArea>

        <main className="min-h-dvh w-full min-w-0 max-w-2xl bg-card pb-[calc(5rem+var(--safe-bottom))] text-card-foreground sm:border-x md:pb-0">
          {children ?? <Outlet />}
        </main>
        <SocialSidebar />
      </div>

      <nav aria-label="Social" className="safe-sides fixed inset-x-0 bottom-0 z-20 border-t bg-background pb-[var(--safe-bottom)] md:hidden">
        <div className="mx-auto flex max-w-lg items-stretch gap-1 px-2 py-1">
          {items.filter((item) => !item.inMore).map((item) => <SocialNavLink key={item.to} item={item} active={item.to === activePath} mobile />)}
          {moreItems.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={unseen ? `More (${unseen} new notifications)` : 'More'} className={cn(mobileControl, moreItems.some((item) => item.to === activePath) ? 'bg-accent text-accent-foreground' : 'text-muted-foreground')}>
                  <span className="relative"><Ellipsis aria-hidden="true" className="size-5" /><Badge count={unseen} /></span>
                  More
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end" sideOffset={8} className="min-w-48 motion-reduce:animate-none">
                {moreItems.map((item) => (
                  <DropdownMenuItem key={item.to} asChild>
                    <Link to={item.to} aria-current={item.to === activePath ? 'page' : undefined} className="min-h-11 aria-[current=page]:font-bold">
                      <item.icon aria-hidden="true" />{item.label}
                      {!!item.badge && <span className="ms-auto rounded-full bg-primary px-2 text-xs font-bold text-primary-foreground">{item.badge}<span className="sr-only"> new</span></span>}
                    </Link>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </nav>
      {composeAction(true)}
      <ComposeDialog open={composeOpen} onOpenChange={setComposeOpen} />
    </div>
  );
}

export function SocialHeader({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <header className={cn('sticky top-0 z-10 border-b bg-card/95 pt-[env(safe-area-inset-top)] text-card-foreground backdrop-blur-md', className)}>{children}</header>
  );
}
