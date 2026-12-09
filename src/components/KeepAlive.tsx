import { Activity, type ContextType, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { UNSAFE_LocationContext as LocationContext, useOutlet } from 'react-router-dom';

import { pathKey, samePlace, setKeptPages } from '@/lib/keptPages';
import { PageShownContext, usePageShown } from '@/lib/pageShown';

/** An address as the router hands it to a page: where it is and how it got there. */
export type Place = ContextType<typeof LocationContext>;

/**
 * A page that stays mounted when the reader leaves it, so coming back is instant and shows
 * it as it was. While put away it is hidden, its effects stop (subscriptions, timers, like an
 * unmounted page) and they start again when it shows. It keeps seeing the address it was
 * left at, so other pages' addresses never reach it.
 */
export function Kept({ shown, place, children }: { shown: boolean; place: Place; children: ReactNode }) {
  // A page kept inside another kept page (a social page in the social section) shows only while both do.
  const outerShown = usePageShown();
  return (
    <Activity mode={shown ? 'visible' : 'hidden'}>
      <LocationContext value={place}>
        <PageShownContext value={outerShown && shown}>
          <PauseWhenHidden>{children}</PauseWhenHidden>
        </PageShownContext>
      </LocationContext>
    </Activity>
  );
}

/** A hidden page must not keep talking: its sound and video stop when it is put away. */
function PauseWhenHidden({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    return () => {
      for (const media of element?.querySelectorAll<HTMLMediaElement>('audio, video') ?? []) media.pause();
    };
  }, []);
  return <div ref={box} className="contents">{children}</div>;
}

/** How many pages one outlet keeps; the least recently seen goes first. */
const MAX_PAGES = 6;

interface Page {
  outlet: ReactNode;
  place: Place;
}

interface Shelf {
  pages: ReadonlyMap<string, Page>;
  /** Paths from least to most recently shown. */
  order: readonly string[];
}

function shelve(shelf: Shelf, path: string, page: Page): Shelf {
  const pages = new Map(shelf.pages).set(path, page);
  const order = [...shelf.order.filter((other) => other !== path), path];
  while (order.length > MAX_PAGES) pages.delete(order.shift()!);
  return { pages, order };
}

const emptyShelf: Shelf = { pages: new Map(), order: [] };

/**
 * An `<Outlet>` whose pages stay mounted after the reader moves to another one: switching
 * between them (Home, Reads, Explore) is instant and keeps each one's feed and place.
 * `keep` picks the paths worth keeping; others render as a plain outlet.
 */
export function KeptOutlet({ keep }: { keep: (path: string) => boolean }) {
  const outlet = useOutlet();
  const place = useContext(LocationContext);
  const path = pathKey(place.location.pathname);
  const kept = keep(path);
  const [shelf, setShelf] = useState(emptyShelf);
  if (kept && !samePlace(shelf.pages.get(path)?.place, place)) setShelf(shelve(shelf, path, { outlet, place }));

  // Links back to a kept page return to it as it was left (its feed, its filter).
  useEffect(() => {
    setKeptPages(new Map([...shelf.pages].map(([key, page]) => [key, page.place.location.search])));
  }, [shelf.pages]);

  return (
    <>
      {[...shelf.pages].map(([key, page]) => (
        <Kept key={key} shown={kept && key === path} place={page.place}>
          {page.outlet}
        </Kept>
      ))}
      {!kept && outlet}
    </>
  );
}
