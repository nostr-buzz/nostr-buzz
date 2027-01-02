/**
 * Whether the Android app around the page is older than the newest one. Android updates only what
 * came from a store, so a copy installed from the website is told here.
 */
export interface AndroidApp {
  /** Undefined for the copies that didn't say it yet: 1.0.139 and before. */
  version?: string;
  /** Up to 1.0.138 the app showed the site in Chrome, whose login the new app can't see. */
  inChrome: boolean;
}

export function installedAndroidApp(agent = navigator.userAgent, referrer = document.referrer): AndroidApp | undefined {
  if (!/Android/.test(agent)) return undefined;
  const own = /NostrBuzzApp\/([\d.]+)/.exec(agent)?.[1];
  if (own) return { version: /^\d+\.\d+\.\d+$/.test(own) ? own : undefined, inChrome: false };
  return referrer.startsWith('android-app://buzz.nostr.app') ? { inChrome: true } : undefined;
}

export function isNewer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((text) => text.split('.').map(Number));
  const at = a.findIndex((part, index) => part !== (b[index] ?? 0));
  return at >= 0 && a[at] > (b[at] ?? 0);
}

/** The newest app, when the installed one is older. */
export function newerAndroidApp(app: AndroidApp | undefined, newest: string | undefined): string | undefined {
  return app && newest && (!app.version || isNewer(newest, app.version)) ? newest : undefined;
}

const LATER_KEY = 'nostr-buzz:android-later';

/** The version put off with "Later": its reminder stays away, Settings still offers it. */
export function putOffVersion(): string | null {
  try {
    return localStorage.getItem(LATER_KEY);
  } catch {
    return null;
  }
}

export function putOff(version: string): void {
  try {
    localStorage.setItem(LATER_KEY, version);
  } catch {
    // Storage blocked: it is offered again next time.
  }
}

const DAY_KEY = 'nostr-buzz:android-later-at';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whether the app that updates itself was told "Later" in the last day. */
export function putOffToday(): boolean {
  try {
    return Number(localStorage.getItem(DAY_KEY)) > Date.now() - DAY_MS;
  } catch {
    return false;
  }
}

export function putOffForToday(): void {
  try {
    localStorage.setItem(DAY_KEY, String(Date.now()));
  } catch {
    // Storage blocked: it is offered again next time.
  }
}

const TRIES_KEY = 'nostr-buzz:android-tries';

/** How often Android was asked to replace this very version, which is still here. */
export function updateTries(version = installedAndroidApp()?.version): number {
  try {
    const [of, count] = (localStorage.getItem(TRIES_KEY) ?? '').split(' ');
    return version && of === version ? Number(count) || 0 : 0;
  } catch {
    return 0;
  }
}

export function noteTry(): void {
  const version = installedAndroidApp()?.version;
  if (!version) return;
  try {
    localStorage.setItem(TRIES_KEY, `${version} ${updateTries(version) + 1}`);
  } catch {
    // Storage blocked: the app goes on trying by itself.
  }
}
