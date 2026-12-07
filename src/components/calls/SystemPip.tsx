import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

function nameWindow(win: Window, title: string) {
  win.document.title = title;
}

/**
 * What a call's window over other apps shows (see useSystemPip): fills it, on a dark
 * ground. Rendered here, it keeps the app's state, styles and event handlers.
 */
export function SystemPip({ window: win, label, children }: { window: Window; label: string; children: ReactNode }) {
  useEffect(() => nameWindow(win, label), [win, label]);
  return createPortal(
    <div role="region" aria-label={label} className="fixed inset-0 overflow-hidden bg-stone-950 text-white select-none">
      {children}
    </div>,
    win.document.body,
  );
}
