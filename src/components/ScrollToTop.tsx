import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType, useSearchParams } from 'react-router-dom';

import { isKeptPage, pageScrollSurface, pageScrollTop, pageViewport } from '@/lib/keptPages';
import { isPersonPath } from '@/lib/profilePath';

/** The item being read (a post with `data-scroll-anchor`) and how far from the top it was. */
interface Anchor {
  id: string;
  /** Which of the items with this id (a post can show twice, as itself and as a repost). */
  index: number;
  top: number;
}

interface Place {
  y: number;
  anchor?: Anchor;
}

/** Where each visited page was left, by history entry, for Back and Forward. */
const positions = new Map<string, Place>();
/** Where each kept page was left, by address, for coming back to it from a tab or bar. */
const keptPlaces = new Map<string, Place>();
const MAX_POSITIONS = 200;

function remember(places: Map<string, Place>, key: string, place: Place) {
  places.delete(key);
  places.set(key, place);
  if (places.size > MAX_POSITIONS) places.delete(places.keys().next().value!);
}

/** Pages put away (kept mounted, hidden) still sit in the document: only the shown ones count. */
function shown(element: HTMLElement) {
  return element.getClientRects().length > 0;
}

/** The item crossing the upper third of the screen, where the reader's eyes are. */
function readAnchor(): Anchor | undefined {
  const pane = pageViewport()?.getBoundingClientRect();
  const line = pane ? pane.top + pane.height / 3 : window.innerHeight / 3;
  const seen = new Map<string, number>();
  for (const element of document.querySelectorAll<HTMLElement>('[data-scroll-anchor]')) {
    if (!shown(element)) continue;
    const id = element.dataset.scrollAnchor ?? '';
    const index = seen.get(id) ?? 0;
    seen.set(id, index + 1);
    const box = element.getBoundingClientRect();
    if (box.bottom > line) return box.height > 0 ? { id, index, top: box.top } : undefined;
  }
  return undefined;
}

function findAnchor(anchor: Anchor): HTMLElement | undefined {
  const matches = [...document.querySelectorAll<HTMLElement>(`[data-scroll-anchor="${CSS.escape(anchor.id)}"]`)].filter(shown);
  return matches[anchor.index] ?? matches[0];
}

/**
 * A new page starts at the top. Back and Forward return to where the page was left (the feed
 * after opening a post), holding the place briefly while its content settles. So does a page
 * kept mounted (a social tab) when the reader comes back to it.
 */
export function ScrollToTop() {
  const location = useLocation();
  const navigation = useNavigationType();
  const [params] = useSearchParams();
  const list = params.get('list');
  const feed = location.pathname === '/social/explore' || location.pathname === '/social/reads' ? params.toString() : '';
  const lastY = useRef(0);
  const lastAnchor = useRef<Anchor>(undefined);
  const shownKey = useRef(location.key);
  const shownAddress = useRef(location.pathname + location.search);

  useEffect(() => {
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    let frame = 0;
    // The page is gone by the time the new one renders, so its reading place is noted as it
    // scrolls and again when a tap or key may leave it.
    const note = () => {
      cancelAnimationFrame(frame);
      lastY.current = pageScrollTop();
      lastAnchor.current = readAnchor();
    };
    const onScroll = (event: Event) => {
      if (event.target !== document && event.target !== window && event.target !== pageViewport()) return;
      lastY.current = pageScrollTop();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(note);
    };
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    document.addEventListener('pointerdown', note, { capture: true, passive: true });
    document.addEventListener('keydown', note, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('pointerdown', note, { capture: true });
      document.removeEventListener('keydown', note, { capture: true });
    };
  }, []);

  // Before anything scrolls for the new entry, keep the place of the one being left.
  useLayoutEffect(() => {
    if (shownKey.current === location.key) return;
    const place = { y: lastY.current, anchor: lastAnchor.current };
    remember(positions, shownKey.current, place);
    if (isKeptPage(shownAddress.current.split('?')[0])) remember(keptPlaces, shownAddress.current, place);
    shownKey.current = location.key;
    shownAddress.current = location.pathname + location.search;
    lastAnchor.current = undefined;
  }, [location.key, location.pathname, location.search]);

  // A link back to a kept page (a tab, the section bar) finds it where it was left. Switching
  // feeds in place (a replace) still starts at the top.
  const saved = navigation === 'POP'
    ? positions.get(location.key)
    : navigation === 'PUSH' && isKeptPage(location.pathname) ? keptPlaces.get(location.pathname + location.search) : undefined;
  const target = saved === undefined ? '' : location.key;
  const shownPage = useRef('');

  useLayoutEffect(() => {
    const before = shownPage.current;
    shownPage.current = location.pathname;
    // A profile that takes its Nostr address in place of its code is still the same page.
    if (navigation === 'REPLACE' && before !== location.pathname && isPersonPath(before) && isPersonPath(location.pathname)) return;
    if (saved === undefined) {
      pageScrollSurface().scrollTo(0, 0);
      lastY.current = 0;
      return;
    }
    // Content from the cache can still settle for a moment (pictures, reposts). Keep the post
    // being read where it was on the screen until it holds, unless the reader scrolls first.
    let frame = 0;
    let stopped = false;
    const started = performance.now();
    const stop = () => {
      stopped = true;
    };
    /** Puts the place back; true once it is exactly there. */
    const place = () => {
      const element = saved.anchor && findAnchor(saved.anchor);
      if (element && saved.anchor) {
        const off = element.getBoundingClientRect().top - saved.anchor.top;
        if (Math.abs(off) > 1) pageScrollSurface().scrollBy(0, off);
        return Math.abs(element.getBoundingClientRect().top - saved.anchor.top) <= 1;
      }
      pageScrollSurface().scrollTo(0, saved.y);
      return Math.abs(pageScrollTop() - saved.y) <= 1;
    };
    // Done once the place has held for a moment, or after a few seconds at most.
    let heldSince = Infinity;
    const restore = () => {
      if (stopped) return;
      const now = performance.now();
      if (place()) heldSince = Math.min(heldSince, now);
      else heldSince = Infinity;
      lastY.current = pageScrollTop();
      const settled = heldSince !== Infinity && now - heldSince >= 500;
      if (!settled && now - started < 3000) frame = requestAnimationFrame(restore);
    };
    restore();
    const options = { passive: true, once: true } as const;
    window.addEventListener('wheel', stop, options);
    window.addEventListener('touchstart', stop, options);
    window.addEventListener('keydown', stop, options);
    return () => {
      stop();
      cancelAnimationFrame(frame);
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('keydown', stop);
    };
    // A new page, list or feed query starts at the top; other search changes keep the place.
    // `saved` is read for the entry named by `target`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, list, feed, target]);

  return null;
}
