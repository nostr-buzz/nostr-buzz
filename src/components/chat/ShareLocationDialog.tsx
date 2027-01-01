import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader2, Locate, LocateFixed, MapPin, Minus, Plus, Radio, Search, SendHorizontal, X } from 'lucide-react';
import { type FormEvent, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react';

import { PlacePin } from '@/components/chat/LocationCard';
import type { LocationMapHandle } from '@/components/chat/LocationMap';
import { useFlatOnceOpen } from '@/components/chat/useFlatOnceOpen';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useDM } from '@/hooks/useDM';
import type { LatLon } from '@/lib/geohash';
import { locale, t, tf } from '@/lib/i18n';
import { distanceMeters, formatCoordinates, type FoundPlace, locationLink, MAP_CREDIT_URL, searchPlaces } from '@/lib/location';
import { cn } from '@/lib/utils';
import { lazy } from '@/lib/lazy';

// Leaflet loads only when someone shares a location.
const LocationMap = lazy(() => import('@/components/chat/LocationMap').then((module) => ({ default: module.LocationMap })));

interface Fix {
  place: LatLon;
  accuracy: number;
}
type Gps = { status: 'locating' } | { status: 'found' } | { status: 'failed'; message: string };

/** Close enough to show a street and its houses. */
const STREET_ZOOM = 16;
const WORLD = { place: { lat: 25, lon: 15 }, zoom: 2 };
/** Minutes a live location can last. */
const LIVE_CHOICES = [15, 30, 60];
/** Nominatim allows one search a second. */
const SEARCH_GAP_MS = 1100;

/** Where the last shared location was, so the next share starts there while finding you. */
let lastPlace: LatLon | undefined;
const remember = (place: LatLon) => {
  lastPlace = place;
};

const supported = () => typeof navigator !== 'undefined' && 'geolocation' in navigator;

function failure(error: GeolocationPositionError): string {
  if (error.code === error.PERMISSION_DENIED) return t('Location access is off.');
  if (error.code === error.TIMEOUT) return t('Finding you took too long.');
  return t("Couldn't find where you are.");
}

const control = 'grid size-10 place-items-center text-foreground outline-none transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:size-11';
const floating = 'border bg-background/95 shadow-md backdrop-blur';

/**
 * Choose a place on a map and send it. The pin stays in the middle and the map moves under it:
 * drag, zoom, search, or jump to where you are. Nothing is sent until Send. With `live`, one can
 * also share where one goes for a while.
 */
export function ShareLocationDialog({ conversationId, live = false, onClose }: { conversationId: string; live?: boolean; onClose(): void }) {
  const { sendText, startLiveLocation } = useDM();
  /** Minutes of live location, while choosing it. */
  const [liveFor, setLiveFor] = useState<number>();
  const map = useRef<LocationMapHandle>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  useFlatOnceOpen(mapBox);
  const [start] = useState(() => (lastPlace ? { place: lastPlace, zoom: STREET_ZOOM } : WORLD));
  const [ready, setReady] = useState(false);
  const [gps, setGps] = useState<Gps>(() => (supported() ? { status: 'locating' } : { status: 'failed', message: t("Location isn't available here.") }));
  const [fix, setFix] = useState<Fix>();
  const [round, setRound] = useState(0);
  /** The pin follows the device until the user moves the map. */
  const [following, setFollowing] = useState(true);
  const [center, setCenter] = useState<LatLon>(start.place);
  const [moving, setMoving] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<FoundPlace[]>();
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lastSearch = useRef(0);
  const search = useRef<AbortController | null>(null);
  const open = useRef(true);
  useEffect(() => () => {
    open.current = false;
    search.current?.abort();
  }, []);

  // Watch the device's position while the dialog is open: the first answer is often rough.
  useEffect(() => {
    if (!supported()) return;
    let current = true;
    const watch = navigator.geolocation.watchPosition(
      (position) => {
        if (!current) return;
        const place = { lat: position.coords.latitude, lon: position.coords.longitude };
        remember(place);
        setFix({ place, accuracy: position.coords.accuracy });
        setGps({ status: 'found' });
      },
      (reason) => {
        if (current) setGps((previous) => (previous.status === 'found' ? previous : { status: 'failed', message: failure(reason) }));
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 },
    );
    return () => {
      current = false;
      navigator.geolocation.clearWatch(watch);
    };
  }, [round]);

  const follow = useEffectEvent((next: Fix) => {
    if (following && distanceMeters(center, next.place) > 3) map.current?.show(next.place, { minZoom: STREET_ZOOM });
  });
  useEffect(() => {
    if (ready && fix) follow(fix);
  }, [ready, fix]);

  function locate() {
    setFollowing(true);
    if (fix) map.current?.show(fix.place, { minZoom: STREET_ZOOM });
    if (gps.status === 'failed' && supported()) {
      setGps({ status: 'locating' });
      setRound((value) => value + 1);
    }
  }

  function clearSearch() {
    search.current?.abort();
    setResults(undefined);
    setSearchError('');
  }

  async function submitSearch(event: FormEvent) {
    event.preventDefault();
    const text = query.trim();
    if (text.length < 2) return;
    search.current?.abort();
    const controller = new AbortController();
    search.current = controller;
    setSearching(true);
    setSearchError('');
    try {
      const wait = lastSearch.current + SEARCH_GAP_MS - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      controller.signal.throwIfAborted();
      lastSearch.current = Date.now();
      const found = await searchPlaces(text, { language: locale(), near: map.current?.bounds(), signal: controller.signal });
      if (!controller.signal.aborted) setResults(found);
    } catch {
      if (!controller.signal.aborted) {
        setResults(undefined);
        setSearchError(t("Couldn't search right now."));
      }
    } finally {
      if (search.current === controller) {
        search.current = null;
        setSearching(false);
      }
    }
  }

  function pick(found: FoundPlace) {
    setFollowing(false);
    setQuery(found.name);
    clearSearch();
    searchField.current?.blur();
    map.current?.show(found.place, found.bounds && distanceMeters(found.bounds[0], found.bounds[1]) > 400 ? { bounds: found.bounds } : { minZoom: 17 });
  }

  const place = following ? fix?.place : center;

  async function send() {
    if (!place || busy || (liveFor && !fix)) return;
    setBusy(true);
    setError('');
    try {
      // The messenger owns delivery and retries once the message enters its outbox.
      if (liveFor && fix) await startLiveLocation(conversationId, fix.place, liveFor * 60);
      else await sendText(conversationId, locationLink(place));
      remember(place);
      if (open.current) onClose();
    } catch {
      if (open.current) setError(t("Couldn't send the location."));
    } finally {
      if (open.current) setBusy(false);
    }
  }

  const title = !following ? t('Selected location') : fix ? t('Your location') : gps.status === 'failed' ? gps.message : t('Finding you…');
  const accuracy = following && fix ? ` · ±${new Intl.NumberFormat(locale()).format(Math.round(fix.accuracy))} m` : '';
  const showingResults = !!results || !!searchError;

  return <Dialog open onOpenChange={(value) => { if (!value && !busy) onClose(); }}>
    <DialogContent showCloseButton={!busy} className="sm:max-w-lg" aria-describedby={undefined}
      // Don't open the keyboard on phones: start on the dialog, not the search field.
      onOpenAutoFocus={(event) => { event.preventDefault(); if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus(); }}
      onEscapeKeyDown={(event) => { if (showingResults) { event.preventDefault(); clearSearch(); } }}>
      <DialogHeader><DialogTitle>{t('Share location')}</DialogTitle></DialogHeader>
      <DialogBody className="space-y-3">
        <div ref={mapBox} className="relative isolate h-[min(55dvh,26rem)] overflow-hidden rounded-xl border bg-muted">
          <Suspense fallback={<Skeleton className="size-full rounded-none" />}>
            <LocationMap ref={map} start={start} fix={fix} label={t('Map')} onReady={() => setReady(true)}
              onMove={(next, isMoving) => { setCenter(next); setMoving(isMoving); }}
              onTouch={() => { setFollowing(false); clearSearch(); }} />
          </Suspense>

          <span className="absolute top-1/2 left-1/2 z-[1000]"><PlacePin lifted={moving && !following} /></span>

          <form role="search" onSubmit={(event) => void submitSearch(event)} className="absolute inset-x-2 top-2 z-[1001]">
            <div className={cn('flex h-11 items-center gap-2 rounded-full ps-3.5 pe-1', floating)}>
              <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <input ref={searchField} type="search" enterKeyHint="search" dir="auto" value={query} aria-label={t('Search places')} placeholder={t('Search places')}
                onChange={(event) => setQuery(event.target.value)}
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden" />
              {searching ? <Loader2 aria-label={t('Searching…')} className="me-2.5 size-4 shrink-0 animate-spin text-muted-foreground" />
                : query && <button type="button" aria-label={t('Clear search')} onClick={() => { setQuery(''); clearSearch(); searchField.current?.focus(); }}
                  className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"><X className="size-4" /></button>}
            </div>
            {showingResults && <ScrollArea asChild>
              <div className={cn('mt-2 max-h-56 overscroll-contain rounded-2xl py-1', floating)}>
                {searchError || !results?.length
                  ? <p role="status" className="px-4 py-3 text-sm text-muted-foreground">{searchError || t('No places found.')}</p>
                  : <ul aria-label={t('Places')}>{results.map((found) => (
                    <li key={found.id}>
                      <button type="button" onClick={() => pick(found)}
                        className="flex w-full items-start gap-3 px-4 py-2.5 text-start outline-none hover:bg-accent focus-visible:bg-accent">
                        <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0">
                          <span dir="auto" className="block truncate text-sm font-medium">{found.name}</span>
                          {found.detail && <span dir="auto" className="block truncate text-xs text-muted-foreground">{found.detail}</span>}
                        </span>
                      </button>
                    </li>
                  ))}</ul>}
              </div>
            </ScrollArea>}
          </form>

          <div className="absolute end-2 bottom-2 z-[1000] flex flex-col items-end gap-2">
            <div className={cn('flex flex-col overflow-hidden rounded-full pointer-coarse:hidden', floating)}>
              <button type="button" aria-label={t('Zoom in')} className={control} onClick={() => map.current?.zoomBy(1)}><Plus className="size-5" /></button>
              <span className="h-px bg-border" />
              <button type="button" aria-label={t('Zoom out')} className={control} onClick={() => map.current?.zoomBy(-1)}><Minus className="size-5" /></button>
            </div>
            <button type="button" aria-label={t('My location')} aria-pressed={following && !!fix} onClick={locate}
              className={cn(control, 'rounded-full', floating, following && fix && 'text-sky-600 dark:text-sky-400')}>
              {following && gps.status === 'locating' ? <Loader2 className="size-5 animate-spin" />
                : following && fix ? <LocateFixed className="size-5" /> : <Locate className="size-5" />}
            </button>
          </div>

          <a href={MAP_CREDIT_URL} target="_blank" rel="noopener noreferrer"
            className="absolute start-1.5 bottom-1.5 z-[1000] rounded bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            © OpenStreetMap
          </a>
        </div>

        <div className="flex items-center gap-3 rounded-xl border bg-card px-3 py-2.5">
          <span aria-hidden="true" className={cn('grid size-10 shrink-0 place-items-center rounded-full',
            following && fix ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400' : 'bg-amber-400/20 text-amber-700 dark:text-amber-400')}>
            {following ? <LocateFixed className="size-5" /> : <MapPin className="size-5" />}
          </span>
          <span className="min-w-0 flex-1">
            <span aria-live="polite" className="block truncate text-sm font-semibold">{title}</span>
            <span className="block truncate text-xs text-muted-foreground tabular-nums">
              {place ? <bdi dir="ltr">{formatCoordinates(place, locale())}{accuracy}</bdi> : t('Move the map to choose.')}
            </span>
          </span>
        </div>
        {live && liveFor === undefined && (
          <button type="button" disabled={!fix} onClick={() => { setLiveFor(LIVE_CHOICES[LIVE_CHOICES.length - 1]); clearSearch(); locate(); }}
            className="flex min-h-11 w-full items-center gap-3 rounded-xl border bg-card px-3 py-2.5 text-start text-sm font-semibold transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
            <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400"><Radio className="size-5" /></span>
            {t('Share live location')}
          </button>
        )}
        {liveFor !== undefined && (
          <fieldset className="space-y-2">
            <legend className="sr-only">{t('Share live location')}</legend>
            <div className="grid grid-cols-3 gap-2">
              {LIVE_CHOICES.map((minutes) => (
                <label key={minutes} className="grid min-h-11 cursor-pointer place-items-center rounded-xl border px-2 text-center text-sm font-medium transition-colors hover:bg-accent/50 has-checked:border-sky-500 has-checked:bg-sky-500/15 has-focus-visible:ring-2 has-focus-visible:ring-ring">
                  <input type="radio" name="live-minutes" className="sr-only" checked={liveFor === minutes} onChange={() => setLiveFor(minutes)} />
                  {minutes === 60 ? t('1 hour') : tf('{n} min', { n: minutes.toLocaleString(locale()) })}
                </label>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">{t('Works while nostr.buzz is open. Stop any time.')}</p>
          </fieldset>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogBody>
      <DialogFooter>
        {liveFor !== undefined && <Button variant="ghost" disabled={busy} onClick={() => setLiveFor(undefined)}>{t('Back')}</Button>}
        <Button disabled={!place || busy || (liveFor !== undefined && !fix)} onClick={() => void send()}>
          {busy ? <Loader2 className="animate-spin" /> : liveFor !== undefined ? <Radio /> : <SendHorizontal />}
          {busy ? t('Sending…') : liveFor !== undefined ? t('Share live') : t('Send')}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
