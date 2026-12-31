import { RefreshCw, X } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from 'react';

import { useCalls } from '@/hooks/useCalls';
import { NoticePortal } from '@/components/NoticeStack';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { applyUpdate, checkForUpdate, consumeJustUpdated, getUpdateState, subscribeUpdate } from '@/lib/appUpdate';

import { t } from '@/lib/i18n';
/** How often an open app asks whether a new version is live. */
const CHECK_EVERY_MS = 5 * 60 * 1000;
/** Coming back after this long away applies a waiting update before the user starts anything. */
const AWAY_MS = 20 * 1000;
/** With the app open but untouched for this long, a waiting update is applied. */
const IDLE_MS = 60 * 1000;

function isTyping(): boolean {
  const element = document.activeElement;
  return element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement || (element instanceof HTMLElement && element.isContentEditable);
}

/**
 * Updates the app on its own, at moments nobody notices: while it is in the background,
 * right as the user returns to it, or after a minute of inactivity. Someone in the middle
 * of using it gets a small "Update" pill instead. Nothing is lost: drafts are saved, and an
 * update never interrupts a call or a message that is still being sent.
 */
export function UpdateManager() {
  const { allConversations: conversations } = useDM();
  const { phase } = useCalls();
  const { toast } = useToast();
  const update = useSyncExternalStore(subscribeUpdate, getUpdateState, getUpdateState);
  /** The version whose pill was closed; it still installs quietly later. */
  const [hidden, setHidden] = useState<string>();
  // Never over a call: the pill would sit on the answer buttons, and a tap on it reloads the app.
  const showPill = update.available && hidden !== update.latest && phase === 'idle';

  const sending = useMemo(
    () => conversations.some((conversation) => conversation.messages.slice(-5).some((message) => message.status === 'sending')),
    [conversations],
  );

  const applyQuietly = useEffectEvent(() => {
    if (getUpdateState().available && !sending && phase === 'idle') applyUpdate(true);
  });

  useEffect(() => {
    if (consumeJustUpdated()) toast({ title: t('nostr.buzz was updated 🐝') });
  }, [toast]);

  useEffect(() => {
    let hiddenAt = document.hidden ? Date.now() : 0;
    let lastActivity = Date.now();

    const check = async () => {
      const available = await checkForUpdate();
      if (available && document.hidden) applyQuietly();
    };

    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        // Leaving the app: the best moment to swap versions.
        applyQuietly();
        return;
      }
      const away = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      lastActivity = Date.now();
      void checkForUpdate().then((available) => {
        if (available && away >= AWAY_MS && !isTyping()) applyQuietly();
      });
    };

    const onActivity = () => {
      lastActivity = Date.now();
    };

    const first = window.setTimeout(() => void check(), 8000);
    const interval = window.setInterval(() => void check(), CHECK_EVERY_MS);
    const idle = window.setInterval(() => {
      if (!document.hidden && Date.now() - lastActivity >= IDLE_MS && !isTyping()) applyQuietly();
    }, 15_000);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', check);
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity, { passive: true });
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      window.clearInterval(idle);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', check);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
    };
  }, []);

  if (!showPill) return null;

  return (
    <NoticePortal>
      <div data-notice="update" className="pointer-events-auto order-2 flex items-center self-center rounded-full border border-amber-300/70 bg-primary text-sm font-semibold text-primary-foreground shadow-lg duration-300 animate-in fade-in slide-in-from-bottom-1 motion-reduce:animate-none">
        <button
          type="button"
          onClick={() => applyUpdate()}
          className="flex items-center gap-2 rounded-full py-2.5 pe-2 ps-4 focus-visible:ring-4 focus-visible:ring-ring/40 focus-visible:outline-none"
        >
          <RefreshCw className="size-4" />
          {t('New version ready. Tap to update')}
        </button>
        <button
          type="button"
          aria-label={t('Close')}
          onClick={() => setHidden(update.latest)}
          className="me-1 flex size-9 items-center justify-center rounded-full hover:bg-black/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X className="size-4" />
        </button>
      </div>
    </NoticePortal>
  );
}
