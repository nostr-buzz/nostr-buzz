import { Suspense, useEffect, useRef, useState } from 'react';
import { useLocation, useMatch, useNavigate } from 'react-router-dom';

import { PageLoading } from '@/components/PageLoading';
import { backLeavesApp } from '@/lib/appHistory';
import { leaveGroupRing, liveMeeting, setLiveMeeting } from '@/lib/calls/groupCall';
import { lazy } from '@/lib/lazy';

const MeetingPage = lazy(() => import('@/pages/MeetingPage'));

interface Place {
  slug: string;
  hash: string;
}

function same(a: Place | null, b: Place | null): boolean {
  return !!a && !!b && a.slug === b.slug && a.hash === b.hash;
}

/**
 * Meetings render here rather than inside the routes, so one under way keeps going when the
 * person leaves its page. Back, a link or the minimize button shrink it to a small window over
 * the rest of the app, like picture in picture; a tap on the window opens its page again.
 */
export function MeetingDock() {
  const slug = useMatch('/meeting/:slug')?.params.slug;
  const { hash } = useLocation();
  const navigate = useNavigate();
  const [live, setLive] = useState<Place | null>(null);
  // Left before getting in, even before its page had loaded: nobody is called into a call its caller gave up.
  const visiting = useRef<string>(undefined);
  useEffect(() => {
    if (!slug) return;
    visiting.current = slug;
    return () => {
      visiting.current = undefined;
      window.setTimeout(() => { if (visiting.current !== slug && liveMeeting() !== slug) leaveGroupRing(slug); });
    };
  }, [slug]);
  const here = slug === undefined ? null : { slug, hash };

  const places = live ? [live] : [];
  if (here && !same(here, live)) places.push(here);

  return places.map((place) => {
    const shown = same(place, here);
    const onLive = (joined: boolean) => {
      setLiveMeeting(place.slug, joined);
      if (!joined) {
        setLive(current => (same(current, place) ? null : current));
        return;
      }
      setLive(place);
      // Opened straight from a link: put the meeting list under it, so Back shrinks the
      // meeting instead of leaving the app and hanging up.
      if (shown && backLeavesApp()) {
        const path = window.location.pathname + window.location.search + window.location.hash;
        void navigate('/meeting', { replace: true });
        void navigate(path);
      }
    };
    return (
      <Suspense key={place.slug + place.hash} fallback={shown ? <PageLoading /> : null}>
        <MeetingPage slug={place.slug} hash={place.hash} minimized={!shown}
          busyElsewhere={!!live && !same(place, live)} onLive={onLive} />
      </Suspense>
    );
  });
}
