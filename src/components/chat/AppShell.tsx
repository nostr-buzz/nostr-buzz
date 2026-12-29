import { useSeoMeta } from '@unhead/react';
import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';

import { ChatSidebar } from '@/components/chat/ChatSidebar';
import { Landing } from '@/components/landing/Landing';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useIsMobile } from '@/hooks/useIsMobile';
import { noteChatList, wasInAppBack } from '@/lib/backNavigation';
import { cn } from '@/lib/utils';
import { trackVisualViewport } from '@/lib/visualViewport';

import { t } from '@/lib/i18n';

const LIST_WIDTH_KEY = 'nostr-buzz:chat-list-width';
const LIST_MIN = 280;
const LIST_MAX = 520;

function storedListWidth(): number | undefined {
  try {
    const width = Number(localStorage.getItem(LIST_WIDTH_KEY));
    return width >= LIST_MIN && width <= LIST_MAX ? width : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Two-pane messenger layout. On phones only one pane shows at a time:
 * the chat list on "/", the open chat / settings everywhere else.
 */
export function AppShell() {
  const { user } = useCurrentUser();
  const { totalUnread } = useDM();
  const isMobile = useIsMobile();
  const location = useLocation();
  const navigationType = useNavigationType();

  useSeoMeta({
    title: totalUnread > 0 ? `(${totalUnread}) nostr.buzz` : 'nostr.buzz',
    description: t('Share posts and articles, chat privately, make voice or video calls, and send bitcoin with your built-in Nostr wallet.'),
  });

  // Keep the composer right on top of the mobile keyboard.
  useEffect(() => (user ? trackVisualViewport() : undefined), [user]);

  // A chat's "All chats" button steps straight back to the list, however many chats were opened since.
  useEffect(() => noteChatList(location.pathname === '/'), [location.key, location.pathname]);

  // The first chat opens with its message box ready: fetch that code while the list is being read.
  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(() => void import('@/components/chat/Composer').catch(() => undefined), 1500);
    return () => window.clearTimeout(timer);
  }, [user]);

  // On wide screens the edge of the chat list drags, as in Telegram, and stays where it was left.
  const [listWidth, setListWidth] = useState(storedListWidth);
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);
  const list = useRef<HTMLElement>(null);
  const onDragStart = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !list.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startWidth: list.current.offsetWidth };
  };
  const onDragMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const delta = (event.clientX - drag.current.startX) * (document.documentElement.dir === 'rtl' ? -1 : 1);
    setListWidth(Math.round(Math.min(LIST_MAX, Math.max(LIST_MIN, drag.current.startWidth + delta))));
  };
  const onDragEnd = () => {
    if (!drag.current) return;
    drag.current = null;
    try {
      if (listWidth) localStorage.setItem(LIST_WIDTH_KEY, String(listWidth));
    } catch { /* Private mode: the width lasts for this visit. */ }
  };
  const resetWidth = () => {
    setListWidth(undefined);
    try { localStorage.removeItem(LIST_WIDTH_KEY); } catch { /* Nothing was stored. */ }
  };

  // Slide panes only for taps inside the app: the system back gesture animates on its own.
  const [slide, setSlide] = useState({ key: location.key, path: location.pathname, animate: navigationType === 'PUSH' });
  if (slide.key !== location.key) setSlide({
    key: location.key, path: location.pathname,
    // An open chat that takes its Nostr address in place of its code goes on sliding in.
    animate: navigationType === 'REPLACE' && slide.path !== '/' && location.pathname !== '/' ? slide.animate : navigationType === 'PUSH' || wasInAppBack(),
  });
  const animate = slide.animate;

  if (!user) return <Landing />;

  const isHome = location.pathname === '/';

  return (
    <div className="app-viewport flex w-full overflow-hidden bg-background">
      <aside
        ref={list}
        aria-label={t('Chats')}
        style={listWidth ? { '--chat-list-width': `${listWidth}px` } as CSSProperties : undefined}
        className={cn(
          'relative h-full w-full min-w-0 flex-col bg-background md:flex md:w-[min(var(--chat-list-width,clamp(19rem,32vw,25rem)),60vw)] md:shrink-0 md:border-e md:bg-sidebar',
          isHome ? 'flex' : 'hidden',
          animate && 'pane-pop',
        )}
      >
        <ChatSidebar key={user.pubkey} owner={user.pubkey} visible={isHome || !isMobile} />
        {/* A thin grip on the list's edge. Double click puts the width back. */}
        <div role="separator" aria-orientation="vertical" aria-label={t('Resize chat list')} title={t('Resize chat list')}
          onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd} onDoubleClick={resetWidth}
          className="absolute inset-y-0 -end-1 z-20 hidden w-2 cursor-col-resize touch-none transition-colors hover:bg-primary/30 active:bg-primary/40 md:block" />
      </aside>
      <main className={cn('h-full min-w-0 flex-1 flex-col', isHome ? 'hidden md:flex' : 'flex', animate && 'pane-push')}>
        {/* Phones never show the welcome pane beside the list: skip it and its 3D bee. */}
        {(!isHome || !isMobile) && <Outlet />}
      </main>
    </div>
  );
}
