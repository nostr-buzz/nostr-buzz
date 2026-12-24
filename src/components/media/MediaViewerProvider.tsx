import { lazy, type ReactNode, Suspense, useCallback, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { MediaViewerContext, type ViewerItem } from '@/contexts/MediaViewerContext';

// The viewer itself loads with the first picture opened: the app starts without it.
const MediaViewer = lazy(() => import('@/components/media/MediaViewer').then((module) => ({ default: module.MediaViewer })));

/** Lets any page open pictures and videos full screen, inside the app. */
export function MediaViewerProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<{ items: ViewerItem[]; index: number; path: string } | null>(null);
  // A picture belongs to the page it was opened on. Moving elsewhere (a tapped notification,
  // the back gesture) must not leave it covering the new page.
  const { pathname } = useLocation();
  const open = useCallback((items: ViewerItem[], index = 0) => {
    if (items.length) setView({ items, index: Math.min(items.length - 1, Math.max(0, index)), path: window.location.pathname });
  }, []);
  const value = useMemo(() => ({ open }), [open]);
  if (view && view.path !== pathname) setView(null);
  return (
    <MediaViewerContext.Provider value={value}>
      {children}
      {view && view.path === pathname && (
        <Suspense fallback={null}>
          <MediaViewer items={view.items} start={view.index} onClose={() => setView(null)} />
        </Suspense>
      )}
    </MediaViewerContext.Provider>
  );
}
