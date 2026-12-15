import { useSeoMeta } from '@unhead/react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, matchPath, useLocation } from 'react-router-dom';

import { Landing } from '@/components/landing/Landing';
import { PageLoading } from '@/components/PageLoading';
import { SectionDock } from '@/components/SectionDock';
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
  const showSectionDock = mobile && !(user && matchPath('/chat/:id', pathname));
  const [full, setFull] = useState(() => !!user || pathname !== '/');
  const [counts, setCounts] = useState({ messenger: 0, social: 0 });
  if (!full && (user || pathname !== '/')) setFull(true);

  return (
    <>
      <Suspense fallback={<PageLoading />}>
        {full ? <FullApp onSectionCountsChange={mobile ? setCounts : undefined} /> : <LightLanding />}
        {showSectionDock && <SectionDock {...counts} showSearch={full} />}
      </Suspense>
    </>
  );
}

export function AppEntry() {
  return <BrowserRouter><AppScreens /></BrowserRouter>;
}
