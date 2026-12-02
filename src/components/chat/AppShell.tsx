import { useSeoMeta } from '@unhead/react';
import { useEffect } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';

import { ChatSidebar } from '@/components/chat/ChatSidebar';
import { Landing } from '@/components/landing/Landing';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useIsMobile } from '@/hooks/useIsMobile';
import { cn } from '@/lib/utils';
import { trackVisualViewport } from '@/lib/visualViewport';

/**
 * Two-pane messenger layout. On phones only one pane shows at a time:
 * the chat list on "/", the open chat / settings everywhere else.
 */
export function AppShell() {
  const { user } = useCurrentUser();
  const { totalUnread } = useDM();
  const { settings } = useChatSettings();
  const isMobile = useIsMobile();
  const location = useLocation();
  const navigationType = useNavigationType();

  useSeoMeta({
    title: totalUnread > 0 ? `(${totalUnread}) nostr.buzz` : 'nostr.buzz',
    description: 'Share posts and articles, chat privately, make voice or video calls, and send bitcoin with your built-in Nostr wallet.',
  });

  // Keep the composer right on top of the mobile keyboard.
  useEffect(() => (user ? trackVisualViewport() : undefined), [user]);

  // Optional layout for iPhones that leave an unpainted strip at the bottom (set in Settings).
  // Phones only: the setting is hidden on desktop, so a stored value must not apply there.
  const fillScreen = settings.edgeToEdge && isMobile;
  useEffect(() => {
    document.documentElement.toggleAttribute('data-fill-screen', fillScreen);
    return () => document.documentElement.removeAttribute('data-fill-screen');
  }, [fillScreen]);

  if (!user) return <Landing />;

  const isHome = location.pathname === '/';
  // Slide panes only for taps inside the app: the system back gesture animates on its own.
  const animate = navigationType === 'PUSH';

  return (
    <div className="app-viewport flex w-full overflow-hidden bg-background">
      <aside
        aria-label="Chats"
        className={cn(
          'h-full w-full min-w-0 flex-col border-r bg-sidebar md:flex md:w-[360px] md:shrink-0 lg:w-[400px]',
          isHome ? 'flex' : 'hidden',
          animate && 'pane-pop',
        )}
      >
        <ChatSidebar />
      </aside>
      <main className={cn('h-full min-w-0 flex-1 flex-col', isHome ? 'hidden md:flex' : 'flex', animate && 'pane-push')}>
        <Outlet />
      </main>
    </div>
  );
}
