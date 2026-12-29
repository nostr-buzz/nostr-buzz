import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { BUZZ_EVENT, BuzzContext, type BuzzContextValue, type BuzzEffectOptions } from '@/contexts/BuzzContext';
import { BOMB_BLAST_MS, BombBlast, BombWord } from '@/components/buzz/BombBlast';
import { EffectMark } from '@/components/buzz/EffectMark';
import { EffectShower } from '@/components/buzz/EffectShower';
import { playEffect, warmEffects } from '@/components/buzz/effects/load';
import type { ScreenBox } from '@/components/buzz/effects/shared';
import { NoticePortal } from '@/components/NoticeStack';
import { useAuthor } from '@/hooks/useAuthor';
import { useChatSettings } from '@/hooks/useChatSettings';
import { chatPath } from '@/lib/chatPath';
import { type ChatEffect, type EffectName, effectShout } from '@/lib/dm/conversation';
import { displayName } from '@/lib/format';
import { isQuiet, quietHoursOf } from '@/lib/quietHours';
import type { ChatSettings } from '@/contexts/AppContext';
import { hapticBuzz } from '@/lib/haptics';
import {
  BOMB_FUSE_MS,
  BOMB_SENT_VIBRATION,
  BOMB_VIBRATION,
  BUZZ_VIBRATION,
  FIREWORKS_BURSTS,
  FIREWORKS_MS,
  FIREWORKS_SENT_BURSTS,
  FIREWORKS_VIBRATION,
  HEARTS_BURST,
  HEARTS_MS,
  HEARTS_VIBRATION,
  playBombSound,
  playBuzzSound,
  playFireworksSound,
  playHeartsSound,
  playRainSound,
  primeAudio,
  RAIN_MS,
  RAIN_VIBRATION,
  SENT_EFFECT_MS,
  SENT_EFFECT_VIBRATION,
} from '@/lib/sounds';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
const OUTGOING_VIBRATION = [90, 50, 90, 50, 160];
const SHAKES = ['buzz-shake', 'buzz-shake-soft', 'bomb-shake'] as const;
type Shake = (typeof SHAKES)[number];

interface Toast extends BuzzEffectOptions {
  key: number;
  effect?: ChatEffect;
}

/** How long each effect holds the screen; another one that lands meanwhile arrives as a buzz. */
const SHOW_MS: Record<EffectName, number> = { bomb: BOMB_BLAST_MS, fireworks: FIREWORKS_MS, hearts: HEARTS_MS, rain: RAIN_MS };
const VIBRATION: Record<EffectName, number[]> = { bomb: BOMB_VIBRATION, fireworks: FIREWORKS_VIBRATION, hearts: HEARTS_VIBRATION, rain: RAIN_VIBRATION };
/** When the app gives a little jolt, in seconds: the first firework bursting, the big heart popping. */
const JOLT_AT: Partial<Record<EffectName, number>> = { fireworks: FIREWORKS_BURSTS[0], hearts: HEARTS_BURST };

/**
 * The bubble of the message an effect was sent on, with its box on screen, when it shows right
 * now: not scrolled away, nor under a header or a dialog.
 */
function messageOnScreen(id: string | undefined): { bubble: HTMLElement; box: ScreenBox } | undefined {
  if (!id) return undefined;
  const row = document.getElementById(`msg-${id}`);
  const bubble = row?.querySelector<HTMLElement>('[data-bubble]') ?? row;
  if (!bubble) return undefined;
  const rect = bubble.getBoundingClientRect();
  if (!rect.width || !rect.height) return undefined;
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const hit = document.elementFromPoint(x, y);
  if (!hit || !bubble.contains(hit)) return undefined;
  return { bubble, box: { x, y, width: rect.width, height: rect.height } };
}

function showLength(effect: ChatEffect, outgoing: boolean): number {
  return outgoing && effect.name !== 'bomb' ? SENT_EFFECT_MS : SHOW_MS[effect.name];
}

/**
 * Owns the "BUZZ!!!" experience: shakes everything rendered inside it, plays the
 * buzz sound, vibrates phones and shows a tappable toast. If a buzz arrives while
 * the tab is hidden, the shake is replayed when the user comes back (within 60s).
 * Supporters' effects go further: a bomb's fuse and explosion, fireworks, a beating heart or an
 * emoji rain drawn over the app, each with its own synthesized sound and vibration. All are drawn
 * in 3D once three.js has loaded, with CSS versions until then.
 */
/** Buzz sounds are on, and this one is the user's own or outside the quiet hours. */
const audible = (settings: ChatSettings, outgoing = false) => settings.buzzSound && (outgoing || !isQuiet(quietHoursOf(settings)));

export function BuzzProvider({ children }: { children: ReactNode }) {
  const { settings } = useChatSettings();
  const shellRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef(settings);
  const pendingRef = useRef<{ options: BuzzEffectOptions; at: number; effect?: ChatEffect } | null>(null);
  /** Until when the effect on screen plays. */
  const busyUntilRef = useRef(0);
  const timersRef = useRef(new Set<number>());
  const [toast, setToast] = useState<Toast | null>(null);
  /** The bomb on screen: drawn in 3D (with a DOM BOOM on top) or all in CSS. */
  const [blast, setBlast] = useState<{ key: number; css: boolean } | null>(null);
  /** Fireworks, hearts or rain in CSS, when they can't play in 3D. */
  const [shower, setShower] = useState<{ key: number; effect: ChatEffect; outgoing: boolean } | null>(null);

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
      if (audible(current, options.outgoing)) playBuzzSound();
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
      if (audible(settingsRef.current, outgoing)) playBombSound(outgoing ? 0.55 : 1);
      window.dispatchEvent(new Event(BUZZ_EVENT));
      const key = Date.now();
      const in3d = playEffect('bomb', { outgoing, start, shake: settingsRef.current.buzzShake });
      setBlast({ key, css: !in3d });
      later(() => {
        shake(outgoing ? 'buzz-shake' : 'bomb-shake');
        window.dispatchEvent(new Event(BUZZ_EVENT));
        if (!outgoing) setToast({ ...options, effect: { name: 'bomb' }, key: Date.now() });
      }, BOMB_FUSE_MS);
      later(() => setBlast(current => (current?.key === key ? null : current)), BOMB_BLAST_MS);
    },
    [later, shake],
  );

  /** Fireworks, hearts or rain: the sound and the picture start together, and the toast with them. */
  const celebrate = useCallback(
    (effect: ChatEffect, options: BuzzEffectOptions) => {
      const outgoing = !!options.outgoing;
      const start = performance.now();
      const current = settingsRef.current;
      if (audible(current, outgoing)) {
        const volume = outgoing ? 0.55 : 1;
        if (effect.name === 'fireworks') playFireworksSound(volume, outgoing ? FIREWORKS_SENT_BURSTS : undefined);
        else if (effect.name === 'hearts') playHeartsSound(volume, outgoing);
        else playRainSound(volume, outgoing);
      }
      window.dispatchEvent(new Event(BUZZ_EVENT));
      const key = Date.now();
      const target = messageOnScreen(options.messageId);
      const in3d = playEffect(effect.name, { outgoing, start, shake: current.buzzShake, emoji: effect.emoji, anchor: target?.box });
      if (in3d && target) {
        // The message gives a little hop as the effect leaves it (as the big heart bursts, for hearts).
        target.bubble.animate([{ scale: '1' }, { scale: '1.06' }, { scale: '1' }], {
          duration: 420,
          delay: effect.name === 'hearts' && !outgoing ? HEARTS_BURST * 1000 : 0,
          easing: 'cubic-bezier(0.3, 1.5, 0.5, 1)',
        });
      }
      if (!in3d) {
        setShower({ key, effect, outgoing });
        later(() => setShower((shown) => (shown?.key === key ? null : shown)), showLength(effect, outgoing));
      }
      const jolt = JOLT_AT[effect.name];
      if (!outgoing && jolt !== undefined) later(() => shake('buzz-shake-soft'), jolt * 1000);
      if (!outgoing) setToast({ ...options, effect, key });
    },
    [later, shake],
  );

  const show = useCallback(
    (effect: ChatEffect, options: BuzzEffectOptions) => {
      busyUntilRef.current = Date.now() + showLength(effect, !!options.outgoing);
      if (effect.name === 'bomb') explode(options);
      else celebrate(effect, options);
    },
    [explode, celebrate],
  );

  const triggerEffect = useCallback(
    (effect: ChatEffect, options: BuzzEffectOptions) => {
      const now = Date.now();
      // One show at a time: an effect that lands during another one arrives as a buzz.
      if (now < busyUntilRef.current) {
        triggerBuzz(options);
        return;
      }
      const outgoing = !!options.outgoing;
      if (settingsRef.current.vibrate) {
        hapticBuzz(outgoing ? (effect.name === 'bomb' ? BOMB_SENT_VIBRATION : SENT_EFFECT_VIBRATION) : VIBRATION[effect.name]);
      }
      // Nobody sees a show in a background tab: keep it, sound and all, for their return.
      if (!outgoing && document.visibilityState === 'hidden') {
        busyUntilRef.current = now + showLength(effect, false);
        pendingRef.current = { options, at: now, effect };
        return;
      }
      show(effect, options);
    },
    [show, triggerBuzz],
  );

  // Replay a buzz or effect that arrived while the tab was in the background.
  useEffect(() => {
    const onVisibility = () => {
      const pending = pendingRef.current;
      if (document.visibilityState !== 'visible' || !pending) return;
      pendingRef.current = null;
      if (Date.now() - pending.at >= 60_000) return;
      if (pending.effect) {
        show(pending.effect, pending.options);
        return;
      }
      shake('buzz-shake');
      flyBees(false);
      setToast({ ...pending.options, key: Date.now() });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [show, shake, flyBees]);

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

  const value = useMemo<BuzzContextValue>(() => ({ triggerBuzz, triggerEffect }), [triggerBuzz, triggerEffect]);

  return (
    <BuzzContext.Provider value={value}>
      <div ref={shellRef} className="buzz-shell">
        {children}
      </div>
      {blast && (blast.css ? <BombBlast key={blast.key} /> : <BombWord key={blast.key} />)}
      {shower && <EffectShower key={shower.key} effect={shower.effect} outgoing={shower.outgoing} />}
      {toast && <BuzzToast key={toast.key} toast={toast} onClose={() => setToast(null)} />}
    </BuzzContext.Provider>
  );
}

/** Each effect's toast colors and words; a plain buzz is amber. */
const TOAST_LOOK: Record<EffectName, { box: string; ring: string; close: string; title: string }> = {
  bomb: {
    box: 'border-orange-500/60 bg-stone-950 text-stone-50',
    ring: 'focus-visible:ring-orange-400/60',
    close: 'text-stone-50/70 hover:bg-stone-50/10 hover:text-stone-50 focus-visible:ring-orange-400/60',
    title: 'text-orange-400',
  },
  fireworks: {
    box: 'border-violet-400/60 bg-indigo-950 text-indigo-50',
    ring: 'focus-visible:ring-violet-300/60',
    close: 'text-indigo-50/70 hover:bg-indigo-50/10 hover:text-indigo-50 focus-visible:ring-violet-300/60',
    title: 'text-violet-300',
  },
  hearts: {
    box: 'border-rose-300/70 bg-rose-600 text-white',
    ring: 'focus-visible:ring-white/60',
    close: 'text-white/75 hover:bg-white/15 hover:text-white focus-visible:ring-white/60',
    title: '',
  },
  rain: {
    box: 'border-sky-300/70 bg-sky-100 text-sky-950',
    ring: 'focus-visible:ring-sky-950/40',
    close: 'text-sky-950/70 hover:bg-sky-950/10 hover:text-sky-950 focus-visible:ring-sky-950/40',
    title: '',
  },
};

const BUZZ_LOOK = {
  box: 'border-amber-300/70 bg-amber-300 text-stone-950',
  ring: 'focus-visible:ring-stone-950/40',
  close: 'text-stone-950/70 hover:bg-stone-950/10 hover:text-stone-950 focus-visible:ring-stone-950/40',
  title: '',
};

function toastWords(effect: ChatEffect | undefined, name: string): { title: string; line: string } {
  switch (effect?.name) {
    case 'bomb':
      return { title: t('BOOM!!!'), line: tf('{name} bombed you · tap to open', { name }) };
    case 'fireworks':
      return { title: t('WOOHOO!!!'), line: tf('{name} sent fireworks · tap to open', { name }) };
    case 'hearts':
      return { title: t('LOVE!!!'), line: tf('{name} sent you love · tap to open', { name }) };
    case 'rain':
      return { title: effectShout(effect), line: tf('{name} made it rain · tap to open', { name }) };
    default:
      return { title: t('BUZZ!!!'), line: tf('{name} buzzed you · tap to open', { name }) };
  }
}

function BuzzToast({ toast, onClose }: { toast: Toast; onClose: () => void }) {
  const navigate = useNavigate();
  const author = useAuthor(toast.from);
  const name = toast.from ? displayName(toast.from, author.data?.metadata) : t('Someone');
  const { effect } = toast;
  const look = effect ? TOAST_LOOK[effect.name] : BUZZ_LOOK;
  const words = toastWords(effect, name);

  return (
    <>
      {!effect && <div className="buzz-flash pointer-events-none fixed inset-0 z-[90]" aria-hidden="true" />}
      <NoticePortal>
        <div
          data-notice="buzz"
          role="status"
          aria-live="assertive"
          className={cn(
            'buzz-toast-in pointer-events-auto relative order-1 flex w-full max-w-sm items-center self-center rounded-2xl border shadow-lg',
            look.box,
          )}
        >
          <button
            type="button"
            onClick={() => {
              if (toast.conversationId) navigate(chatPath(toast.conversationId));
              onClose();
            }}
            className={cn('flex min-w-0 flex-1 items-center gap-3 rounded-2xl py-3 pe-14 ps-4 text-start outline-none focus-visible:ring-4', look.ring)}
          >
            {effect
              ? <EffectMark effect={effect} className="size-12 shrink-0" />
              : <img src="/bee.png" alt="" className="bee-wiggle size-12 shrink-0 drop-shadow" />}
            <span className="min-w-0">
              <span className={cn('block font-display text-xl font-extrabold tracking-tight', look.title)}>{words.title}</span>
              <span className="block truncate text-sm font-medium">{words.line}</span>
            </span>
          </button>
          <button
            type="button"
            aria-label={t('Close')}
            onClick={onClose}
            className={cn(
              'absolute top-1/2 end-2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none',
              look.close,
            )}
          >
            <X className="size-5" />
          </button>
        </div>
      </NoticePortal>
    </>
  );
}
