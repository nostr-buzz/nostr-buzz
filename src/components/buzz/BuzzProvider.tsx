import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { BUZZ_EVENT, BuzzContext, type BuzzContextValue, type BuzzEffectOptions } from '@/contexts/BuzzContext';
import { BOMB_BLAST_MS, BombBlast, BombWord } from '@/components/buzz/BombBlast';
import { BombMark } from '@/components/buzz/BombMark';
import { playEffect, warmEffects } from '@/components/buzz/effects/load';
import { NoticePortal } from '@/components/NoticeStack';
import { useAuthor } from '@/hooks/useAuthor';
import { useChatSettings } from '@/hooks/useChatSettings';
import { conversationRoute } from '@/lib/dm/conversation';
import { displayName } from '@/lib/format';
import { hapticBuzz } from '@/lib/haptics';
import { BOMB_FUSE_MS, BOMB_SENT_VIBRATION, BOMB_VIBRATION, BUZZ_VIBRATION, playBombSound, playBuzzSound, primeAudio } from '@/lib/sounds';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
const OUTGOING_VIBRATION = [90, 50, 90, 50, 160];
const SHAKES = ['buzz-shake', 'buzz-shake-soft', 'bomb-shake'] as const;
type Shake = (typeof SHAKES)[number];

interface Toast extends BuzzEffectOptions {
  key: number;
  bomb?: boolean;
}

/**
 * Owns the "BUZZ!!!" experience: shakes everything rendered inside it, plays the
 * buzz sound, vibrates phones and shows a tappable toast. If a buzz arrives while
 * the tab is hidden, the shake is replayed when the user comes back (within 60s).
 * Bombs go further: a fuse, an explosion drawn over the app and a synthesized boom.
 * Both are drawn in 3D once three.js has loaded, with the CSS versions until then.
 */
export function BuzzProvider({ children }: { children: ReactNode }) {
  const { settings } = useChatSettings();
  const shellRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef(settings);
  const pendingRef = useRef<{ options: BuzzEffectOptions; at: number; bomb?: boolean } | null>(null);
  const lastBombRef = useRef(0);
  const timersRef = useRef(new Set<number>());
  const [toast, setToast] = useState<Toast | null>(null);
  /** The bomb on screen: drawn in 3D (with a DOM BOOM on top) or all in CSS. */
  const [blast, setBlast] = useState<{ key: number; css: boolean } | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
  });

  // three.js loads once the app has settled, so even the first buzz or bomb plays in 3D.
  useEffect(() => {
    const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
    if (nav.connection?.saveData) return;
    let idle: number | undefined;
    const timer = window.setTimeout(() => {
      idle = window.requestIdleCallback?.(() => warmEffects(), { timeout: 5000 });
      if (idle === undefined) warmEffects();
    }, 4000);
    return () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
    };
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, []);

  const later = useCallback((run: () => void, ms: number) => {
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      run();
    }, ms);
    timersRef.current.add(timer);
  }, []);

  const shake = useCallback((className: Shake) => {
    const element = shellRef.current;
    if (!element || !settingsRef.current.buzzShake) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    element.classList.remove(...SHAKES);
    // Force a reflow so back-to-back buzzes restart the animation.
    void element.offsetWidth;
    element.classList.add(className);
    window.setTimeout(() => element.classList.remove(className), 1000);
  }, []);

  /** Bees fly across the screen in 3D, when the effects have loaded. */
  const flyBees = useCallback((outgoing: boolean) => {
    playEffect('buzz', { outgoing, start: performance.now(), shake: settingsRef.current.buzzShake });
  }, []);

  const triggerBuzz = useCallback(
    (options: BuzzEffectOptions) => {
      const current = settingsRef.current;
      if (current.buzzSound) playBuzzSound();
      // Let any animated 3D bees on screen join in.
      window.dispatchEvent(new Event(BUZZ_EVENT));

      if (options.outgoing) {
        // A shorter buzz in the sender's hand too.
        if (current.vibrate) hapticBuzz(OUTGOING_VIBRATION);
        shake('buzz-shake-soft');
        flyBees(true);
        return;
      }

      if (current.vibrate) hapticBuzz(BUZZ_VIBRATION);
      if (document.visibilityState === 'hidden') {
        pendingRef.current = { options, at: Date.now() };
      } else {
        shake('buzz-shake');
        flyBees(false);
      }
      setToast({ ...options, key: Date.now() });
    },
    [shake, flyBees],
  );

  /** The fuse burns, then the blast: sound, picture, shaking and toast all meet at BOMB_FUSE_MS. */
  const explode = useCallback(
    (options: BuzzEffectOptions) => {
      const outgoing = !!options.outgoing;
      const start = performance.now();
      if (settingsRef.current.buzzSound) playBombSound(outgoing ? 0.55 : 1);
      window.dispatchEvent(new Event(BUZZ_EVENT));
      const key = Date.now();
      const in3d = playEffect('bomb', { outgoing, start, shake: settingsRef.current.buzzShake });
      setBlast({ key, css: !in3d });
      later(() => {
        shake(outgoing ? 'buzz-shake' : 'bomb-shake');
        window.dispatchEvent(new Event(BUZZ_EVENT));
        if (!outgoing) setToast({ ...options, bomb: true, key: Date.now() });
      }, BOMB_FUSE_MS);
      later(() => setBlast(current => (current?.key === key ? null : current)), BOMB_BLAST_MS);
    },
    [later, shake],
  );

  const triggerBomb = useCallback(
    (options: BuzzEffectOptions) => {
      const now = Date.now();
      // One explosion at a time: a bomb that lands during another one arrives as a buzz.
      if (now - lastBombRef.current < BOMB_BLAST_MS) {
        triggerBuzz(options);
        return;
      }
      lastBombRef.current = now;
      const current = settingsRef.current;
      if (options.outgoing) {
        if (current.vibrate) hapticBuzz(BOMB_SENT_VIBRATION);
        explode(options);
        return;
      }
      if (current.vibrate) hapticBuzz(BOMB_VIBRATION);
      // Nobody sees a blast in a background tab: keep it, sound and all, for their return.
      if (document.visibilityState === 'hidden') {
        pendingRef.current = { options, at: now, bomb: true };
        return;
      }
      explode(options);
    },
    [explode, triggerBuzz],
  );

  // Replay a buzz or bomb that arrived while the tab was in the background.
  useEffect(() => {
    const onVisibility = () => {
      const pending = pendingRef.current;
      if (document.visibilityState !== 'visible' || !pending) return;
      pendingRef.current = null;
      if (Date.now() - pending.at >= 60_000) return;
      if (pending.bomb) {
        lastBombRef.current = Date.now();
        explode(pending.options);
        return;
      }
      shake('buzz-shake');
      flyBees(false);
      setToast({ ...pending.options, key: Date.now() });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [explode, shake, flyBees]);

  // Browsers only allow audio after a gesture: unlock it on the first interaction.
  useEffect(() => {
    const unlock = () => primeAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const value = useMemo<BuzzContextValue>(() => ({ triggerBuzz, triggerBomb }), [triggerBuzz, triggerBomb]);

  return (
    <BuzzContext.Provider value={value}>
      <div ref={shellRef} className="buzz-shell">
        {children}
      </div>
      {blast && (blast.css ? <BombBlast key={blast.key} /> : <BombWord key={blast.key} />)}
      {toast && <BuzzToast key={toast.key} toast={toast} onClose={() => setToast(null)} />}
    </BuzzContext.Provider>
  );
}

function BuzzToast({ toast, onClose }: { toast: Toast; onClose: () => void }) {
  const navigate = useNavigate();
  const author = useAuthor(toast.from);
  const name = toast.from ? displayName(toast.from, author.data?.metadata) : t('Someone');
  const bomb = !!toast.bomb;

  return (
    <>
      {!bomb && <div className="buzz-flash pointer-events-none fixed inset-0 z-[90]" aria-hidden="true" />}
      <NoticePortal>
        <div
          data-notice="buzz"
          role="status"
          aria-live="assertive"
          className={cn(
            'buzz-toast-in pointer-events-auto relative order-1 flex w-full max-w-sm items-center self-center rounded-2xl border shadow-lg',
            bomb ? 'border-orange-500/60 bg-stone-950 text-stone-50' : 'border-amber-300/70 bg-amber-300 text-stone-950',
          )}
        >
          <button
            type="button"
            onClick={() => {
              if (toast.conversationId) navigate(conversationRoute(toast.conversationId));
              onClose();
            }}
            className={cn(
              'flex min-w-0 flex-1 items-center gap-3 rounded-2xl py-3 pe-14 ps-4 text-start outline-none focus-visible:ring-4',
              bomb ? 'focus-visible:ring-orange-400/60' : 'focus-visible:ring-stone-950/40',
            )}
          >
            {bomb
              ? <BombMark className="size-12 shrink-0" />
              : <img src="/bee.png" alt="" className="bee-wiggle size-12 shrink-0 drop-shadow" />}
            <span className="min-w-0">
              <span className={cn('block font-display text-xl font-extrabold tracking-tight', bomb && 'text-orange-400')}>
                {bomb ? t('BOOM!!!') : t('BUZZ!!!')}
              </span>
              <span className="block truncate text-sm font-medium">
                {bomb ? tf('{name} bombed you · tap to open', { name }) : tf('{name} buzzed you · tap to open', { name })}
              </span>
            </span>
          </button>
          <button
            type="button"
            aria-label={t('Close')}
            onClick={onClose}
            className={cn(
              'absolute top-1/2 end-2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none',
              bomb
                ? 'text-stone-50/70 hover:bg-stone-50/10 hover:text-stone-50 focus-visible:ring-orange-400/60'
                : 'text-stone-950/70 hover:bg-stone-950/10 hover:text-stone-950 focus-visible:ring-stone-950/40',
            )}
          >
            <X className="size-5" />
          </button>
        </div>
      </NoticePortal>
    </>
  );
}
