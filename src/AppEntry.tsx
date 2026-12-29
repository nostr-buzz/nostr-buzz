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

/** Reading down this far hides Hive's top bar; coming back up this far shows it. */
const HEADER_HIDE_PX = 12;
const HEADER_SHOW_PX = 32;
/** This near the top of the page the bar is always there. */
const HEADER_ALWAYS_PX = 160;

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
  // The landing stands on its own: the sections come once there is an account, or a page to read.
  const showSectionDock = mobile && !(user ? matchPath('/chat/:id', pathname) : pathname === '/');
  const [full, setFull] = useState(() => !!user || pathname !== '/');
  const [counts, setCounts] = useState({ messenger: 0, social: 0 });
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  // Hive on a phone: the top bar lies over the page and slides away while reading down, as on X.
  // Because it is over the page, not above it, the posts stay exactly where they are when it goes.
  const hive = pathname === '/social' || pathname.startsWith('/social/');
  const overlay = mobile && hive;
  useLayoutEffect(() => {
    const pane = viewport.current;
    const shell = frame.current;
    if (!mobile || !pane || !shell) return;
    const dock = shell.querySelector<HTMLElement>(':scope > .mobile-section-nav');
    // The room the bar takes at the top of the page, and the height left for the page under it.
    const measure = () => {
      const bar = overlay && headerSlot ? headerSlot.offsetHeight : 0;
      shell.style.setProperty('--top-bar', bar + 'px');
      pane.style.setProperty('--page-height', pane.clientHeight - bar - (dock?.offsetHeight ?? 0) + 'px');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    if (headerSlot) observer.observe(headerSlot);
    if (dock) observer.observe(dock);
    return () => {
      observer.disconnect();
      shell.style.removeProperty('--top-bar');
      pane.style.removeProperty('--page-height');
    };
  }, [mobile, overlay, headerSlot, showSectionDock]);
  // While writing an article the bar holds the formatting buttons: it stays.
  const hides = overlay && !pathname.startsWith('/social/reads/write');
  useEffect(() => {
    const pane = viewport.current;
    const shell = frame.current;
    if (!hides || !pane || !shell) return;
    let last = pane.scrollTop;
    let height = pane.scrollHeight;
    let hidden = false;
    const set = (hide: boolean) => {
      if (hide === hidden) return;
      hidden = hide;
      shell.toggleAttribute('data-header-hidden', hide);
    };
    const onScroll = () => {
      const top = pane.scrollTop;
      // Near the top the bar is always there, however the page got here (a tap on a tab jumps up).
      if (top <= HEADER_ALWAYS_PX) {
        set(false);
        height = pane.scrollHeight;
        last = top;
        return;
      }
      // The page moved by itself (a picture took its shape, more posts arrived): that is not
      // the reader's thumb, and must not flip the bar back and forth.
      if (pane.scrollHeight !== height) {
        height = pane.scrollHeight;
        last = top;
        return;
      }
      const moved = top - last;
      // Carrying on the way the bar already agrees with: measure a turn from here.
      if (hidden ? moved >= 0 : moved <= 0) {
        last = top;
        return;
      }
      // Down a little hides it; coming back takes a clear move up, not a wobbling thumb.
      if (hidden ? moved > -HEADER_SHOW_PX : moved < HEADER_HIDE_PX) return;
      set(!hidden);
      last = top;
    };
    pane.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      pane.removeEventListener('scroll', onScroll);
      set(false);
    };
    // A new page starts with its bar in view.
  }, [hides, pathname]);
  if (!full && (user || pathname !== '/')) setFull(true);

  return (
    <div ref={frame} className="page-frame" data-header-overlay={overlay ? '' : undefined}>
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
