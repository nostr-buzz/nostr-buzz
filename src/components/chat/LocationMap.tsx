import 'leaflet/dist/leaflet.css';

import { circle, circleMarker, divIcon, latLngBounds, map as createMap, marker, type Marker, tileLayer, type Map as LeafletMap } from 'leaflet';
import { type ReactNode, type Ref, useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { LatLon } from '@/lib/geohash';
import { type Bounds, TILE_TEMPLATE } from '@/lib/location';
import { cn } from '@/lib/utils';

export interface LocationMapHandle {
  /** Moves the map so a place is under the pin, zoomed to fit `bounds` or to at least `minZoom`. */
  show(place: LatLon, options?: { bounds?: Bounds; minZoom?: number }): void;
  zoomBy(delta: number): void;
  /** What the map shows, once it is zoomed in enough to mean "near here". */
  bounds(): Bounds | undefined;
}

/** Something of ours at a place on the map, such as a person's picture. */
export interface MapPin {
  id: string;
  place: LatLon;
  content: ReactNode;
  /** Drawn over the others. */
  front?: boolean;
}

interface LocationMapProps {
  ref?: Ref<LocationMapHandle>;
  start: { place: LatLon; zoom: number };
  /** Where the device is, drawn as a blue dot in its accuracy circle. */
  fix?: { place: LatLon; accuracy: number };
  pins?: readonly MapPin[];
  label: string;
  className?: string;
  /** The place under the pin, while the map moves and once it stops. */
  onMove(center: LatLon, moving: boolean): void;
  /** The user dragged the map or moved it with the keyboard. */
  onTouch(): void;
  onReady(): void;
}

const MAX_ZOOM = 19;
const PAN_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

function PinMarker({ map, pin: { place: { lat, lon }, content, front } }: { map: LeafletMap; pin: MapPin }) {
  const [box] = useState(() => {
    const element = document.createElement('div');
    element.className = 'absolute -translate-x-1/2 -translate-y-1/2';
    return element;
  });
  const placed = useRef<Marker | null>(null);
  useEffect(() => {
    const icon = divIcon({ html: box, className: '', iconSize: [0, 0] });
    const added = marker([0, 0], { icon, interactive: false, keyboard: false }).addTo(map);
    placed.current = added;
    return () => {
      placed.current = null;
      added.remove();
    };
  }, [map, box]);
  useEffect(() => {
    placed.current?.setLatLng([lat, lon]).setZIndexOffset(front ? 10_000 : 0);
  }, [lat, lon, front]);
  return createPortal(content, box);
}

/**
 * A movable OpenStreetMap map for choosing a place: the place is always the map's center, so
 * zooming never moves it and dragging the map moves the place under a fixed pin.
 */
export function LocationMap({ ref, start, fix, pins, label, className, onMove, onTouch, onReady }: LocationMapProps) {
  const element = useRef<HTMLDivElement>(null);
  const instance = useRef<LeafletMap | null>(null);
  const [drawn, setDrawn] = useState<LeafletMap>();
  const initial = useRef(start);
  const moved = useEffectEvent((center: LatLon, moving: boolean) => onMove(center, moving));
  const touched = useEffectEvent(() => onTouch());
  const ready = useEffectEvent(() => onReady());

  useEffect(() => {
    const container = element.current;
    if (!container) return;
    const { place, zoom } = initial.current;
    const map = createMap(container, {
      center: [place.lat, place.lon],
      zoom,
      minZoom: 2,
      maxZoom: MAX_ZOOM,
      zoomSnap: 0.5,
      zoomControl: false,
      attributionControl: false,
      worldCopyJump: true,
      // Zoom around the pin, never around the finger or the cursor.
      scrollWheelZoom: 'center',
      touchZoom: 'center',
      doubleClickZoom: 'center',
      wheelPxPerZoomLevel: 90,
    });
    tileLayer(TILE_TEMPLATE, { maxZoom: MAX_ZOOM, className: 'map-tiles' }).addTo(map);

    let frame = 0;
    const report = (moving: boolean) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const center = map.getCenter();
        moved({ lat: center.lat, lon: wrap(center.lng) }, moving);
      });
    };
    map.on('movestart move', () => report(true));
    map.on('moveend', () => report(false));
    map.on('dragstart', () => touched());
    const onKey = (event: KeyboardEvent) => {
      if (PAN_KEYS.has(event.key)) touched();
    };
    container.addEventListener('keydown', onKey);
    // The dialog opens with an animation: keep the map's idea of its size right.
    const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    observer.observe(container);
    instance.current = map;
    setDrawn(map);
    report(false);
    ready();
    return () => {
      observer.disconnect();
      container.removeEventListener('keydown', onKey);
      instance.current = null;
      // Closing mid-flight: stop the animation first, or its next frame touches removed panes.
      map.stop();
      map.off();
      // Stopping reports one last move.
      cancelAnimationFrame(frame);
      try {
        map.remove();
      } catch {
        // A half finished Leaflet gesture can throw while tearing down; the map is gone either way.
      }
    };
  }, []);

  useEffect(() => {
    const map = instance.current;
    if (!map || !fix) return;
    const at: [number, number] = [fix.place.lat, fix.place.lon];
    const area = circle(at, { radius: fix.accuracy, color: '#0ea5e9', weight: 1, opacity: 0.6, fillColor: '#0ea5e9', fillOpacity: 0.12, interactive: false }).addTo(map);
    const dot = circleMarker(at, { radius: 7, color: '#ffffff', weight: 3, fillColor: '#0ea5e9', fillOpacity: 1, interactive: false }).addTo(map);
    return () => {
      area.remove();
      dot.remove();
    };
  }, [fix]);

  useImperativeHandle(ref, () => ({
    show(place, options = {}) {
      const map = instance.current;
      if (!map) return;
      const at: [number, number] = [place.lat, place.lon];
      let zoom = Math.max(map.getZoom(), options.minZoom ?? 0);
      if (options.bounds) {
        const [southWest, northEast] = options.bounds;
        zoom = Math.min(17, map.getBoundsZoom(latLngBounds([southWest.lat, southWest.lon], [northEast.lat, northEast.lon])));
      }
      if (reducedMotion()) map.setView(at, zoom, { animate: false });
      else if (Math.abs(zoom - map.getZoom()) > 2 || map.distance(map.getCenter(), at) > 20000) {
        // Leaflet only stretches the dot and its circle in flight, until they cover the map: they wait for the landing.
        const drawings = map.getPane('overlayPane');
        if (drawings) drawings.style.visibility = 'hidden';
        map.once('moveend', () => { if (drawings) drawings.style.visibility = ''; });
        map.flyTo(at, zoom, { duration: 1.1 });
      }
      else map.setView(at, zoom, { animate: true });
    },
    zoomBy(delta) {
      const map = instance.current;
      if (map) map.setZoom(map.getZoom() + delta, { animate: !reducedMotion() });
    },
    bounds() {
      const map = instance.current;
      if (!map || map.getZoom() < 5) return undefined;
      const view = map.getBounds();
      return [{ lat: view.getSouth(), lon: wrap(view.getWest()) }, { lat: view.getNorth(), lon: wrap(view.getEast()) }];
    },
  }), []);

  return (
    <>
      <div ref={element} role="application" aria-label={label}
        className={cn('location-map size-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset', className)} />
      {drawn && pins?.map((pin) => <PinMarker key={pin.id} map={drawn} pin={pin} />)}
    </>
  );
}
