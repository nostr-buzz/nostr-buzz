import { Download } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { NoticePortal } from '@/components/NoticeStack';
import { UpdateDialog } from '@/components/UpdateDialog';
import { useCalls } from '@/hooks/useCalls';
import {
  canUpdateDesktopApp,
  checkDesktopUpdate,
  getDesktopUpdate,
  installDesktopUpdate,
  subscribeDesktopUpdate,
} from '@/lib/desktopUpdate';
import { tf } from '@/lib/i18n';

/** How often the app asks GitHub for a new version of itself. */
const CHECK_EVERY_MS = 30 * 60 * 1000;
/** Coming back to the app after this long asks again. */
const RECHECK_AFTER_MS = 10 * 60 * 1000;

/**
 * In the desktop app: says when a new version of the app is out and installs it on "Update".
 * The app downloads it right here, with its progress shown, then restarts into it. "Later"
 * leaves a small pill that updates in one click. Never over a call.
 */
export function DesktopUpdate() {
  const { phase } = useCalls();
  const { state, asked } = useSyncExternalStore(subscribeDesktopUpdate, getDesktopUpdate, getDesktopUpdate);
  /** The version put off with "Later": its dialog stays closed, the pill offers it instead. */
  const [later, setLater] = useState<string>();
  // Asked for again (Settings, "Check now"): the dialog opens even after "Later".
  const [seenAsk, setSeenAsk] = useState(asked);
  if (asked !== seenAsk) {
    setSeenAsk(asked);
    setLater(undefined);
  }

  useEffect(() => {
    if (!canUpdateDesktopApp()) return;
    let last = 0;
    const check = () => {
      last = Date.now();
      void checkDesktopUpdate();
    };
    const onVisibility = () => {
      if (!document.hidden && Date.now() - last >= RECHECK_AFTER_MS) check();
    };
    const first = window.setTimeout(check, 3000);
    const interval = window.setInterval(check, CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', check);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', check);
    };
  }, []);

  const version = state?.available;
  if (!state || !version || state.stage === 'none') return null;

  const busy = state.stage === 'downloading' || state.stage === 'installing';
  const open = busy || (later !== version && phase === 'idle');
  const percent = state.progress === null ? undefined : Math.round(state.progress * 100);
  const update = () => {
    setLater(undefined);
    void installDesktopUpdate();
  };

  return (
    <>
      <UpdateDialog
        open={open}
        text={tf('Version {version} is ready. The app restarts to install it.', { version })}
        stage={state.stage}
        percent={percent}
        onLater={() => setLater(version)}
        onUpdate={update}
      />

      {!open && phase === 'idle' && (
        <NoticePortal>
          <button
            type="button"
            data-notice="desktop-update"
            onClick={update}
            className="pointer-events-auto order-2 flex items-center gap-2 self-center rounded-full border border-amber-300/70 bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-lg duration-300 animate-in fade-in slide-in-from-bottom-1 focus-visible:ring-4 focus-visible:ring-ring/40 focus-visible:outline-none motion-reduce:animate-none"
          >
            <Download className="size-4" />
            {tf('Update to {version}', { version })}
          </button>
        </NoticePortal>
      )}
    </>
  );
}
