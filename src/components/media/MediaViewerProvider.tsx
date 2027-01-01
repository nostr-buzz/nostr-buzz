import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

import type { PictureOrigin } from '@/components/media/MediaViewer';
import { MediaViewerContext, type ViewerItem } from '@/contexts/MediaViewerContext';
import { lazy } from '@/lib/lazy';

// The viewer itself loads with the first picture opened: the app starts without it.
const MediaViewer = lazy(() => import('@/components/media/MediaViewer').then((module) => ({ default: module.MediaViewer })));

/** Where the picture that was just tapped sits on the page, so the viewer can grow out of it. */
function tappedPicture(tap: { target: EventTarget | null; at: number } | undefined): PictureOrigin | undefined {
  if (!tap || performance.now() - tap.at > 1000 || !(tap.target instanceof Element)) return undefined;
  const picture = tap.target instanceof HTMLImageElement ? tap.target : tap.target.closest('button, a, [role="button"]')?.querySelector('img');
  const rect = picture?.getBoundingClientRect();
  return rect && rect.width > 24 && rect.height > 24 ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : undefined;
}

/** Lets any page open pictures and videos full screen, inside the app. */
export function MediaViewerProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<{ items: ViewerItem[]; index: number; path: string; origin?: PictureOrigin } | null>(null);
  // A picture belongs to the page it was opened on. Moving elsewhere (a tapped notification,
  // the back gesture) must not leave it covering the new page.
  const { pathname } = useLocation();
  const tap = useRef<{ target: EventTarget | null; at: number }>(undefined);
  useEffect(() => {
    const remember = (event: MouseEvent) => { tap.current = { target: event.target, at: performance.now() }; };
    window.addEventListener('click', remember, true);
    return () => window.removeEventListener('click', remember, true);
  }, []);
  const open = useCallback((items: ViewerItem[], index = 0) => {
    if (items.length) setView({ items, index: Math.min(items.length - 1, Math.max(0, index)), path: window.location.pathname, origin: tappedPicture(tap.current) });
  }, []);
  const value = useMemo(() => ({ open }), [open]);
  if (view && view.path !== pathname) setView(null);
  return (
    <MediaViewerContext.Provider value={value}>
      {children}
      {view && view.path === pathname && (
        <Suspense fallback={null}>
          <MediaViewer items={view.items} start={view.index} origin={view.origin} onClose={() => setView(null)} />
        </Suspense>
      )}
    </MediaViewerContext.Provider>
  );
}
