/**
 * Pages and sections that stay mounted (hidden) after the reader leaves them, so going back
 * to them is instant and shows them as they were left. This module only remembers where
 * each was left; `KeepAlive` keeps them mounted.
 */

import type { Place } from '@/components/KeepAlive';

/** A path without a trailing slash, as pages are kept by. */
export function pathKey(pathname: string): string {
  return pathname.replace(/\/+$/, '') || '/';
}

/** Social pages kept mounted, by path, with the search each was left at. */
let keptPages: ReadonlyMap<string, string> = new Map();

export function setKeptPages(pages: ReadonlyMap<string, string>) {
  keptPages = pages;
}

/** True while the page at this path is kept mounted, so it can come back where it was left. */
export function isKeptPage(pathname: string): boolean {
  const path = pathKey(pathname);
  return path === MORE_PATH || keptPages.has(path);
}

/** The address of a kept page as it was left (its feed, its filter), or the path itself. */
export function keptPageHref(path: string): string {
  return path + (keptPages.get(pathKey(path)) ?? '');
}

export const MORE_PATH = '/more';

export type Section = 'messenger' | 'more' | 'social' | 'meeting' | 'wallet' | 'settings';

/** The section a path belongs to; undefined for pages outside them (profiles, posts, invites). */
export function sectionOf(pathname: string): Section | undefined {
  const path = pathKey(pathname);
  if (path === '/' || /^\/chat\/[^/]+$/.test(path)) return 'messenger';
  if (path === MORE_PATH) return 'more';
  if (path === '/social/more') return undefined; // The legacy directory redirects outside Social.
  if (path === '/social' || path.startsWith('/social/')) return 'social';
  if (path === '/meeting') return 'meeting';
  if (path === '/wallet') return 'wallet';
  if (path === '/settings') return 'settings';
  return undefined;
}

const sectionLeftAt = new Map<Section, string>();

export function rememberSection(section: Section, href: string) {
  sectionLeftAt.set(section, href);
}

/**
 * Where a link to Messages or Social goes: back to the page it was left on, like switching
 * apps. On phones Messages opens on its chat list, which is where its bar is.
 */
export function sectionHref(section: 'messenger' | 'social'): string {
  const left = sectionLeftAt.get(section);
  if (section === 'messenger') return left && !window.matchMedia('(max-width: 767px)').matches ? left : '/';
  return left && isKeptPage(left.split('?')[0]) ? left : '/social';
}

/** Phone pages scroll in the space between the header and dock. */
export function pageViewport() {
  return document.getElementById('mobile-page-viewport');
}

export function pageScrollSurface() {
  return pageViewport() ?? window;
}

export function pageScrollTop() {
  return pageViewport()?.scrollTop ?? window.scrollY;
}

/** A tap on the tab already open takes its page back to the top, as in native apps. */
export function scrollPageToTop(surface: Window | HTMLElement = pageScrollSurface()) {
  surface.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

/**
 * True when two places are the same address. Coming back to a kept page at the address it
 * was left at hands it the place it already has, so nothing in it renders again: it only
 * shows.
 */
export function samePlace(a: Place | undefined, b: Place): boolean {
  return !!a && a.location.pathname === b.location.pathname && a.location.search === b.location.search
    && a.location.hash === b.location.hash && a.location.state === b.location.state;
}
