import { useCallback, useEffect, useEffectEvent, useState } from 'react';

/**
 * A call's own window that floats over every other app, like Google Meet's picture in
 * picture. It uses Document Picture-in-Picture: Chrome and Edge on computers. Chrome
 * opens it by itself when the person switches away during a call (camera or microphone
 * on), and `open` does it from a click. Elsewhere `supported` is false and nothing changes.
 */

interface DocumentPip extends EventTarget {
  readonly window: Window | null;
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

// Not in TypeScript's DOM types yet.
interface PipMediaSession {
  setActionHandler(action: 'enterpictureinpicture', handler: (() => void) | null): void;
}

function documentPip(): DocumentPip | undefined {
  return (window as Window & { documentPictureInPicture?: DocumentPip }).documentPictureInPicture;
}

// The browser keeps one handler per action: the newest call or meeting answers it.
const autoOpeners: (() => void)[] = [];
function updateAutoOpen() {
  if (!('mediaSession' in navigator)) return;
  try {
    (navigator.mediaSession as unknown as PipMediaSession).setActionHandler('enterpictureinpicture', autoOpeners.at(-1) ?? null);
  } catch {
    // This browser can't open the window by itself; the button still can.
  }
}

/** The new window starts blank: give it this page's styles, language and direction. */
function dress(target: Document) {
  const source = document.documentElement;
  target.documentElement.className = source.className;
  target.documentElement.lang = source.lang;
  target.documentElement.dir = source.dir;
  target.documentElement.style.cssText = source.style.cssText;
  for (const sheet of Array.from(document.styleSheets)) {
    // Copied as text, so the styles apply at once, before anything is drawn.
    let rules: string;
    try {
      rules = Array.from(sheet.cssRules, rule => rule.cssText).join('\n');
    } catch {
      if (!sheet.href) continue;
      const link = target.createElement('link');
      link.rel = 'stylesheet';
      link.href = sheet.href;
      target.head.append(link);
      continue;
    }
    const style = target.createElement('style');
    if (sheet.media.mediaText) style.media = sheet.media.mediaText;
    style.textContent = rules;
    target.head.append(style);
  }
}

/** Draw into the window with `<SystemPip>` while `window` is set. */
export function useSystemPip({ live }: {
  /** Under way: Chrome may open the window by itself when the person switches away. */
  live: boolean;
}) {
  const [supported] = useState(() => !!documentPip());
  const [pipWindow, setPipWindow] = useState<Window | null>(null);

  const open = useCallback(async () => {
    const api = documentPip();
    if (!api) return;
    try {
      const win = await api.requestWindow({ width: 400, height: 300 });
      dress(win.document);
      win.addEventListener('pagehide', () => setPipWindow(current => current === win ? null : current), { once: true });
      setPipWindow(win);
    } catch {
      // No click to open it from, or the person turned it off for this site.
    }
  }, []);
  const close = useCallback(() => pipWindow?.close(), [pipWindow]);

  const openFromBrowser = useEffectEvent(() => void open());
  useEffect(() => {
    if (!live || !documentPip()) return;
    const handler = () => openFromBrowser();
    autoOpeners.push(handler);
    updateAutoOpen();
    return () => {
      autoOpeners.splice(autoOpeners.indexOf(handler), 1);
      updateAutoOpen();
    };
  }, [live]);

  // The window goes when its call does.
  useEffect(() => {
    if (!pipWindow) return;
    return () => pipWindow.close();
  }, [pipWindow]);

  return { supported, window: pipWindow, open, close };
}
