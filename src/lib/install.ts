/**
 * "Install app" support. Chromium browsers fire `beforeinstallprompt` when the app can be
 * installed; holding on to that event lets the app offer its own install button.
 * (Safari has no such event: there the user adds the app from the Share menu.)
 */
import { useSyncExternalStore } from 'react';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let pending: InstallPromptEvent | undefined;
const listeners = new Set<() => void>();

function set(event: InstallPromptEvent | undefined) {
  pending = event;
  for (const listener of listeners) listener();
}

/** Start listening for the browser's install offer. Call once at startup. */
export function watchInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Keep the browser's own mini-banner away; the app shows the offer in its menu.
    event.preventDefault();
    set(event as InstallPromptEvent);
  });
  window.addEventListener('appinstalled', () => set(undefined));
}

/** Show the browser's install dialog. Resolves to true when the user installed the app. */
export async function promptInstall(): Promise<boolean> {
  const event = pending;
  if (!event) return false;
  set(undefined);
  try {
    await event.prompt();
    return (await event.userChoice).outcome === 'accepted';
  } catch {
    return false;
  }
}

export interface IOSBrowser {
  name: 'safari' | 'chrome' | 'other';
  /** Safari's major version, which is also the iOS version (0 for other browsers). */
  version: number;
}

/**
 * The browser on an iPhone or iPad, for its own install steps. Since iOS 26 Safari names its
 * real version only in `Version/`: the iOS version in its user agent stays at 18.
 */
export function iosBrowser(): IOSBrowser {
  const agent = navigator.userAgent;
  if (/CriOS\//.test(agent)) return { name: 'chrome', version: 0 };
  // Other browsers, and apps that open pages inside themselves.
  if (!/Safari\//.test(agent) || /FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|YaBrowser|GSA\/|FBAN|FBAV|Instagram|Line\/|Twitter/.test(agent)) {
    return { name: 'other', version: 0 };
  }
  return { name: 'safari', version: Number(/Version\/(\d+)/.exec(agent)?.[1] ?? 0) };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while the browser is ready to install the app. */
export function useCanInstall(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => pending !== undefined,
    () => false,
  );
}

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

/** False while the device reports no network connection. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}
