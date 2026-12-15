import { useSeoMeta } from '@unhead/react';
import { useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';

import { ChatSidebar } from '@/components/chat/ChatSidebar';
import { Landing } from '@/components/landing/Landing';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useIsMobile } from '@/hooks/useIsMobile';
import { wasInAppBack } from '@/lib/backNavigation';
import { cn } from '@/lib/utils';
import { isAppleTouchDevice, trackVisualViewport } from '@/lib/visualViewport';

import { t } from '@/lib/i18n';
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
    description: t('Share posts and articles, chat privately, make voice or video calls, and send bitcoin with your built-in Nostr wallet.'),
  });

  // Keep the composer right on top of the mobile keyboard.
  useEffect(() => (user ? trackVisualViewport() : undefined), [user]);

  // Optional layout for iPhones that leave an unpainted strip at the bottom (set in Settings).
  // Phones only: the setting is hidden on desktop, so a stored value must not apply there.
  // iPhones only: on any other phone a stored value must not stretch the app past the screen.
  const fillScreen = settings.edgeToEdge && isMobile && isAppleTouchDevice();
  useEffect(() => {
    document.documentElement.toggleAttribute('data-fill-screen', fillScreen);
    return () => document.documentElement.removeAttribute('data-fill-screen');
  }, [fillScreen]);

  // Slide panes only for taps inside the app: the system back gesture animates on its own.
  const [slide, setSlide] = useState({ key: location.key, animate: navigationType === 'PUSH' });
  if (slide.key !== location.key) setSlide({ key: location.key, animate: navigationType === 'PUSH' || wasInAppBack() });
  const animate = slide.animate;

  if (!user) return <Landing />;

  const isHome = location.pathname === '/';

  return (
    <div className="app-viewport flex w-full overflow-hidden bg-background">
      <aside
        aria-label={t('Chats')}
        className={cn(
          'h-full w-full min-w-0 flex-col bg-background md:flex md:w-[clamp(19rem,32vw,25rem)] md:shrink-0 md:border-e md:bg-sidebar',
          isHome ? 'flex' : 'hidden',
          animate && 'pane-pop',
        )}
      >
        <ChatSidebar key={user.pubkey} owner={user.pubkey} visible={isHome || !isMobile} />
      </aside>
      <main className={cn('h-full min-w-0 flex-1 flex-col', isHome ? 'hidden md:flex' : 'flex', animate && 'pane-push')}>
        {/* Phones never show the welcome pane beside the list: skip it and its 3D bee. */}
        {(!isHome || !isMobile) && <Outlet />}
      </main>
    </div>
  );
}
