import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType, useSearchParams } from 'react-router-dom';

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
const MAX_POSITIONS = 200;

function remember(key: string, place: Place) {
  positions.delete(key);
  positions.set(key, place);
  if (positions.size > MAX_POSITIONS) positions.delete(positions.keys().next().value!);
}

/** The item crossing the upper third of the screen, where the reader's eyes are. */
function readAnchor(): Anchor | undefined {
  const line = window.innerHeight / 3;
  const seen = new Map<string, number>();
  for (const element of document.querySelectorAll<HTMLElement>('[data-scroll-anchor]')) {
    const id = element.dataset.scrollAnchor ?? '';
    const index = seen.get(id) ?? 0;
    seen.set(id, index + 1);
    const box = element.getBoundingClientRect();
    if (box.bottom > line) return box.height > 0 ? { id, index, top: box.top } : undefined;
  }
  return undefined;
}

function findAnchor(anchor: Anchor): HTMLElement | undefined {
  const matches = document.querySelectorAll<HTMLElement>(`[data-scroll-anchor="${CSS.escape(anchor.id)}"]`);
  return matches[anchor.index] ?? matches[0];
}

/**
 * A new page starts at the top. Back and Forward return to where the page was left (the feed
 * after opening a post), holding the place briefly while its content settles.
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

  useEffect(() => {
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    let frame = 0;
    // The page is gone by the time the new one renders, so its reading place is noted as it
    // scrolls and again when a tap or key may leave it.
    const note = () => {
      cancelAnimationFrame(frame);
      lastY.current = window.scrollY;
      lastAnchor.current = readAnchor();
    };
    const onScroll = () => {
      lastY.current = window.scrollY;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(note);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('pointerdown', note, { capture: true, passive: true });
    document.addEventListener('keydown', note, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('pointerdown', note, { capture: true });
      document.removeEventListener('keydown', note, { capture: true });
    };
  }, []);

  // Before anything scrolls for the new entry, keep the place of the one being left.
  useLayoutEffect(() => {
    if (shownKey.current === location.key) return;
    remember(shownKey.current, { y: lastY.current, anchor: lastAnchor.current });
    shownKey.current = location.key;
    lastAnchor.current = undefined;
  }, [location.key]);

  const saved = navigation === 'POP' ? positions.get(location.key) : undefined;
  const target = saved === undefined ? '' : location.key;

  useLayoutEffect(() => {
    if (saved === undefined) {
      window.scrollTo(0, 0);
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
        if (Math.abs(off) > 1) window.scrollBy(0, off);
        return Math.abs(element.getBoundingClientRect().top - saved.anchor.top) <= 1;
      }
      window.scrollTo(0, saved.y);
      return Math.abs(window.scrollY - saved.y) <= 1;
    };
    // Done once the place has held for a moment, or after a few seconds at most.
    let heldSince = Infinity;
    const restore = () => {
      if (stopped) return;
      const now = performance.now();
      if (place()) heldSince = Math.min(heldSince, now);
      else heldSince = Infinity;
      lastY.current = window.scrollY;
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
