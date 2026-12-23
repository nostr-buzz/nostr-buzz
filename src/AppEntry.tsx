import { ScrollArea } from '@/components/ui/scroll-area';
import { useSeoMeta } from '@unhead/react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BrowserRouter, matchPath, useLocation } from 'react-router-dom';

import { Landing } from '@/components/landing/Landing';
import { MobileHeaderContext } from '@/contexts/MobileHeaderContext';
import { PageLoading } from '@/components/PageLoading';
import { SectionDock } from '@/components/SectionDock';
import { useChatSettings } from '@/hooks/useChatSettings';
import { isStandalone } from '@/lib/push/client';
import { isAppleTouchDevice, setInstalledViewportFit } from '@/lib/visualViewport';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useIsMobile } from '@/hooks/useIsMobile';
import { t } from '@/lib/i18n';

const loadApp = () => import('./AppRouter');
const FullApp = lazy(loadApp);

function LightLanding() {
  useSeoMeta({
    title: 'nostr.buzz',
    description: t('Share posts and articles, chat privately, make voice or video calls, and send bitcoin with your built-in Nostr wallet.'),
  });

  // Fetch the whole app while the visitor reads, so joining opens it at once. Not on Data Saver.
  useEffect(() => {
    const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
    if (nav.connection?.saveData) return;
    const fetchApp = () => void loadApp().catch(() => undefined);
    let idle: number | undefined;
    const timer = window.setTimeout(() => {
      idle = window.requestIdleCallback?.(fetchApp, { timeout: 5000 });
      if (idle === undefined) fetchApp();
    }, 3000);
    return () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
    };
  }, []);

  return <Landing />;
}

/**
 * Picks what to start with. A visitor at the home address gets the landing on its own: a first
 * download without chats, calls, the wallet or stories, which nobody logged out can use. Everyone
 * else, and the visitor once they join or follow a link, gets the whole app.
 */
function AppScreens() {
  const { user } = useCurrentUser();
  const { pathname } = useLocation();
  const mobile = useIsMobile();
  const { settings } = useChatSettings();
  useLayoutEffect(() => {
    if (isAppleTouchDevice() && isStandalone()) setInstalledViewportFit(settings.edgeToEdge);
  }, [settings.edgeToEdge]);
  const showSectionDock = mobile && !(user && matchPath('/chat/:id', pathname));
  const [full, setFull] = useState(() => !!user || pathname !== '/');
  const [counts, setCounts] = useState({ messenger: 0, social: 0 });
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = viewport.current;
    if (!mobile || !pane) return;
    const measure = () => pane.style.setProperty('--page-height', pane.clientHeight + 'px');
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => {
      observer.disconnect();
      pane.style.removeProperty('--page-height');
    };
  }, [mobile]);
  // Hive on a phone: the top bar steps aside while reading down and comes back on the way up, as on X.
  const hive = pathname === '/social' || pathname.startsWith('/social/');
  useEffect(() => {
    const pane = viewport.current;
    if (!mobile || !hive || !pane || !headerSlot) return;
    let last = pane.scrollTop;
    let hidden = false;
    const set = (hide: boolean) => {
      if (hide === hidden) return;
      hidden = hide;
      if (hide) headerSlot.style.setProperty('--header-height', headerSlot.offsetHeight + 'px');
      headerSlot.toggleAttribute('data-hidden', hide);
    };
    const onScroll = () => {
      const top = pane.scrollTop;
      // Small moves (a resting thumb, the bounce at an edge) change nothing.
      if (Math.abs(top - last) < 12) return;
      set(top > last && top > 160);
      last = top;
    };
    pane.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      pane.removeEventListener('scroll', onScroll);
      set(false);
    };
    // A new page starts with its bar in view.
  }, [mobile, hive, headerSlot, pathname]);
  if (!full && (user || pathname !== '/')) setFull(true);

  return (
    <div className="page-frame">
      {mobile && <div ref={setHeaderSlot} className="mobile-header-slot" />}
      <ScrollArea asChild axis="both" className="overlay-rail page-scroll-frame" media="(width < 48rem)">
        <div ref={viewport} className="page-viewport" id={mobile ? 'mobile-page-viewport' : undefined}>
          <MobileHeaderContext value={mobile ? headerSlot : null}>
            <Suspense fallback={<PageLoading shell />}>
              {full ? <FullApp onSectionCountsChange={mobile ? setCounts : undefined} /> : <LightLanding />}
            </Suspense>
          </MobileHeaderContext>
        </div>
      </ScrollArea>
      {showSectionDock && <SectionDock {...counts} />}
    </div>
  );
}

export function AppEntry() {
  return <BrowserRouter><AppScreens /></BrowserRouter>;
}
