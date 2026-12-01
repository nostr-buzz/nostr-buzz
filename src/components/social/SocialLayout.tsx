import { Bell, Home, MessageCircle, PenSquare, Settings, User, Users } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ReactNode, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';

import { ScrollArea } from '@/components/ui/scroll-area';
import { LoginArea } from '@/components/auth/LoginArea';
import { UserAvatar } from '@/components/chat/UserAvatar';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { ComposeDialog } from '@/components/social/PostComposer';
import { SocialSidebar } from '@/components/social/SocialSidebar';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useUnseenNotifications } from '@/hooks/useSocialSeen';
import { displayName } from '@/lib/format';
import { cn } from '@/lib/utils';

interface NavItem {
  to: string;
  label: string;
  icon: typeof Home;
  badge?: number;
  end?: boolean;
}

function Badge({ count }: { count?: number }) {
  if (!count) return null;
  return (
    <span className="absolute -top-1 -right-1.5 min-w-[18px] rounded-full bg-primary px-1 text-center text-[11px] leading-[18px] font-bold text-primary-foreground">
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** X-style frame for the social pages: side navigation on wide screens, a bottom bar on phones. */
export function SocialLayout({ children }: { children?: ReactNode }) {
  const { user, metadata } = useCurrentUser();
  const { totalUnread } = useDM();
  const unseen = useUnseenNotifications();
  const [composeOpen, setComposeOpen] = useState(false);
  const npub = user ? nip19.npubEncode(user.pubkey) : undefined;

  const items: NavItem[] = [
    { to: '/social', label: 'Home', icon: Home, end: true },
    { to: '/social/people', label: 'People', icon: Users },
    ...(user ? [{ to: '/social/notifications', label: 'Notifications', icon: Bell, badge: unseen }] : []),
    { to: '/', label: 'Messages', icon: MessageCircle, badge: user ? totalUnread : undefined, end: true },
    ...(npub ? [{ to: `/${npub}`, label: 'Profile', icon: User }] : []),
  ];

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex max-w-7xl justify-center">
        {/* Side navigation (tablet and desktop). */}
        <ScrollArea asChild className="sticky top-[env(safe-area-inset-top)] hidden h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-20 shrink-0 md:flex xl:w-64">
          <aside className="flex flex-col items-center gap-1 overscroll-y-contain px-2 py-3 xl:items-stretch [&>*]:shrink-0">
            <AppSwitcher current="social" collapsible className="mb-3 xl:self-start" />
            <nav aria-label="Social" className="flex flex-col gap-1">
              {[...items, ...(user ? [{ to: '/settings', label: 'Settings', icon: Settings }] : [])].map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  // The label is hidden while the sidebar shows icons only.
                  aria-label={item.badge ? `${item.label} (${item.badge} new)` : item.label}
                  title={item.label}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-4 rounded-full p-3 text-xl transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none xl:pr-6',
                      isActive && 'bg-accent font-bold',
                    )
                  }
                >
                  <span className="relative">
                    <item.icon className="size-6" />
                    <Badge count={item.badge} />
                  </span>
                  <span className="hidden xl:inline">{item.label}</span>
                </NavLink>
              ))}
            </nav>
            {user && (
              <Button className="mt-4 size-12 rounded-full p-0 text-base font-bold xl:h-12 xl:w-full" onClick={() => setComposeOpen(true)} aria-label="Post">
                <PenSquare className="xl:hidden" />
                <span className="hidden xl:inline">Post</span>
              </Button>
            )}
            <div className="mt-auto">
              {user ? (
                <NavLink to={`/${npub}`} className="flex items-center gap-3 rounded-full p-2 hover:bg-accent">
                  <UserAvatar pubkey={user.pubkey} className="size-10" />
                  <span className="hidden min-w-0 xl:block">
                    <span className="block truncate font-bold" dir="auto">
                      {displayName(user.pubkey, metadata)}
                    </span>
                  </span>
                </NavLink>
              ) : (
                <LoginArea className="w-full" />
              )}
            </div>
          </aside>
        </ScrollArea>

        <main className="min-h-dvh w-full max-w-[600px] min-w-0 border-x pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0">{children ?? <Outlet />}</main>
        <SocialSidebar />
      </div>

      {/* Phones: bottom bar and a compose button. */}
      <nav
        aria-label="Social"
        className="safe-sides fixed inset-x-0 bottom-0 z-20 flex border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      >
        {items.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            aria-label={item.label}
            className={({ isActive }) => cn('flex flex-1 justify-center py-3', isActive ? 'text-foreground' : 'text-muted-foreground')}
          >
            {({ isActive }) => (
              <span className="relative">
                <item.icon className={cn('size-6', isActive && 'stroke-[2.5]')} />
                <Badge count={item.badge} />
              </span>
            )}
          </NavLink>
        ))}
      </nav>
      {user && (
        <button
          type="button"
          aria-label="New post"
          onClick={() => setComposeOpen(true)}
          className="fixed right-[calc(1rem+env(safe-area-inset-right))] bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-20 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform active:scale-95 md:hidden"
        >
          <PenSquare className="size-6" />
        </button>
      )}
      <ComposeDialog open={composeOpen} onOpenChange={setComposeOpen} />
    </div>
  );
}

/** Sticky page header for social pages (title row, optional tabs below). */
export function SocialHeader({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <header className={cn('sticky top-0 z-10 border-b bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur-md', className)}>{children}</header>
  );
}
