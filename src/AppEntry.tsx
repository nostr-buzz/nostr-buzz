import { useSeoMeta } from '@unhead/react';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, useLocation } from 'react-router-dom';

import { Landing } from '@/components/landing/Landing';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { t } from '@/lib/i18n';

const loadApp = () => import('./AppRouter');
const FullApp = lazy(loadApp);

/** A link inside the landing that leaves the home address opens the whole app there. */
function LeaveOnNavigate({ onLeave }: { onLeave(): void }) {
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname !== '/') onLeave();
  }, [pathname, onLeave]);
  return null;
}

function LightLanding({ onLeave }: { onLeave(): void }) {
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

  return (
    <BrowserRouter>
      <LeaveOnNavigate onLeave={onLeave} />
      <Landing />
    </BrowserRouter>
  );
}

/**
 * Picks what to start with. A visitor at the home address gets the landing on its own: a first
 * download without chats, calls, the wallet or stories, which nobody logged out can use. Everyone
 * else, and the visitor once they join or follow a link, gets the whole app.
 */
export function AppEntry() {
  const { user } = useCurrentUser();
  const [full, setFull] = useState(() => !!user || window.location.pathname !== '/');
  if (!full && user) setFull(true);
  const leave = useCallback(() => setFull(true), []);

  if (!full) return <LightLanding onLeave={leave} />;
  return (
    <Suspense>
      <FullApp />
    </Suspense>
  );
}
