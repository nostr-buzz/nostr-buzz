/**
 * The desktop app (Mac, Windows, Linux): nostr.buzz in its own window, and the computer's app
 * for nostr: links. It marks the page it shows with `window.nostrBuzzDesktop`.
 */

/** Where the desktop app's own update stands, as the app reports it. */
export interface DesktopUpdateState {
  /** The app's version. */
  current: string;
  /** The newer version on GitHub, once found. */
  available: string | null;
  stage: 'none' | 'available' | 'downloading' | 'installing' | 'failed';
  /** From 0 to 1 while it downloads, when the size is known. */
  progress: number | null;
}

/** What the desktop app offers the site about its own updates (apps from 1.0.4 on). */
export interface DesktopUpdateBridge {
  /** Asks GitHub for a newer version. */
  check(): Promise<unknown>;
  state(): Promise<unknown>;
  /** Downloads the new version in the app, puts it in place and restarts the app. */
  install(): Promise<unknown>;
}

/** Explicit native Save As and access only to the last successfully saved Buzz Connect file. */
export interface DesktopReceivedFilesBridge {
  save(name: string, blob: Blob, signal?: AbortSignal): Promise<{ id: string; canOpen: boolean } | null>;
  open(id: string): Promise<void>;
  reveal(id: string): Promise<void>;
}

declare global {
  interface Window {
    nostrBuzzDesktop?: { readonly version: string; readonly update?: DesktopUpdateBridge; readonly connect?: { open(): Promise<void> }; readonly receivedFiles?: DesktopReceivedFilesBridge };
  }
}

/** The computers the desktop app is made for. */
export type DesktopPlatform = 'mac' | 'windows' | 'linux';

/** The site itself. */
export const WEBSITE_URL = 'https://nostr.buzz';

/** The latest release of the desktop app, with every file (.deb, .rpm and .msi too). */
export const DESKTOP_RELEASES_URL = 'https://github.com/nostr-buzz/nostr-buzz/releases/latest';

/**
 * The latest version for each computer. Every release also has its installers under these
 * names, so the links stay the same (.github/workflows/release.yml).
 */
export const DESKTOP_DOWNLOADS: Record<DesktopPlatform, string> = {
  mac: `${DESKTOP_RELEASES_URL}/download/nostr.buzz-mac.dmg`,
  windows: `${DESKTOP_RELEASES_URL}/download/nostr.buzz-windows-setup.exe`,
  linux: `${DESKTOP_RELEASES_URL}/download/nostr.buzz-linux.AppImage`,
};

/** The latest Android app, under a name that stays the same too. */
export const ANDROID_DOWNLOAD = `${DESKTOP_RELEASES_URL}/download/nostr.buzz-android.apk`;

/** True inside the desktop app. */
export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && window.nostrBuzzDesktop !== undefined;
}

/** The computer this runs on, when the desktop app is made for it (not phones or tablets). */
export function desktopPlatform(): DesktopPlatform | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const agent = navigator.userAgent;
  if (/Android|iPhone|iPad|iPod|Mobile|CrOS/i.test(agent)) return undefined;
  if (/Macintosh/.test(agent)) return navigator.maxTouchPoints > 1 ? undefined : 'mac';
  if (/Windows/.test(agent)) return 'windows';
  if (/Linux|X11/.test(agent)) return 'linux';
  return undefined;
}
