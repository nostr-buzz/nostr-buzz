import { PUSH_SERVER } from '@/lib/push/client';

/**
 * How fast the app is on this device, sent only when its owner turned that on (Settings, Privacy &
 * safety), once per visit. It holds four numbers, the app's version, phone or computer, and where
 * in the app's own code an error happened. Never an account, a page, or anything a person wrote.
 */
const values: { first?: number; largest?: number; tap?: number; shift?: number } = {};
const faults = new Set<string>();
const MAX_FAULTS = 5;

let sharing = false;
let watching = false;
let sent = false;

export function setMetricsSharing(on: boolean): void {
  sharing = on && !!PUSH_SERVER && import.meta.env.PROD;
  if (sharing) watch();
}

function observe(type: string, handle: (entry: PerformanceEntry) => void, extra: Record<string, unknown> = {}): void {
  try {
    new PerformanceObserver((list) => list.getEntries().forEach(handle)).observe({ type, buffered: true, ...extra });
  } catch {
    // This browser doesn't measure it.
  }
}

function watch(): void {
  if (watching || typeof PerformanceObserver === 'undefined') return;
  watching = true;
  observe('paint', (entry) => { if (entry.name === 'first-contentful-paint') values.first = entry.startTime; });
  observe('largest-contentful-paint', (entry) => { values.largest = entry.startTime; });
  observe('event', (entry) => {
    if ((entry as PerformanceEntry & { interactionId?: number }).interactionId) values.tap = Math.max(values.tap ?? 0, entry.duration);
  }, { durationThreshold: 40 });
  observe('layout-shift', (entry) => {
    const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
    if (!shift.hadRecentInput) values.shift = (values.shift ?? 0) + shift.value * 1000;
  });
  window.addEventListener('error', (event) => note(event.error));
  window.addEventListener('unhandledrejection', (event) => note(event.reason));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') send(); });
}

/** The error's type and its place in our code. Its message may quote what someone wrote, so it stays here. */
function note(error: unknown): void {
  if (!(error instanceof Error) || faults.size >= MAX_FAULTS) return;
  const place = /\/assets\/[\w.-]+\.js:\d+:\d+/.exec(error.stack ?? '')?.[0];
  if (place && /^[A-Z][A-Za-z]+$/.test(error.name)) faults.add(`${error.name} ${place}`);
}

function send(): void {
  if (!sharing || sent || values.first === undefined) return;
  sent = true;
  void fetch(`${PUSH_SERVER}/metrics`, {
    method: 'POST',
    keepalive: true,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({
      release: __APP_RELEASE__,
      device: window.matchMedia('(pointer: coarse)').matches ? 'phone' : 'desktop',
      values,
      faults: [...faults],
    }),
  }).catch(() => undefined);
}
