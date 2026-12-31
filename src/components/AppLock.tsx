import { ScrollArea } from '@/components/ui/scroll-area';
import { useNostrLogin } from '@nostrify/react/login';
import { Delete, Fingerprint } from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { BeeMark } from '@/components/brand/Brand';
import { Button } from '@/components/ui/button';
import { useAppLock } from '@/hooks/useAppLock';
import { forgetLock, type LockConfig, type PinLength, pinWait, unlockWithBiometrics, unlockWithPin, waitText } from '@/lib/appLock';
import { hapticBuzz } from '@/lib/haptics';
import { keyVault } from '@/lib/keyVault';
import { locale, t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
/** Persian and Arabic keyboards type their own digits. */
const OTHER_DIGITS = ['۰۱۲۳۴۵۶۷۸۹', '٠١٢٣٤٥٦٧٨٩'];

/** A typed key as a digit 0 to 9, whatever digits the keyboard writes. */
function digitOf(key: string): string | undefined {
  if (/^[0-9]$/.test(key)) return key;
  for (const digits of OTHER_DIGITS) {
    const index = digits.indexOf(key);
    if (index >= 0) return String(index);
  }
  return undefined;
}

/**
 * Dots and a phone-style keypad for a PIN. Digits can also be typed, and Backspace deletes.
 * When the PIN is full it goes to `onComplete`; a false answer shakes the dots and clears them.
 */
export function PinPad({ length, onComplete, onInput, disabled = false, corner, compact = false, label }: {
  length: PinLength;
  /** The full PIN. Resolves false when it is wrong. */
  onComplete: (pin: string) => Promise<boolean> | boolean;
  /** A digit was typed or deleted, so an old message can go. */
  onInput?: () => void;
  disabled?: boolean;
  /** The key left of 0, such as face or fingerprint. */
  corner?: { label: string; icon: ReactNode; onClick: () => void };
  compact?: boolean;
  /** What the keypad is for, read out by screen readers. */
  label: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [shakes, setShakes] = useState(0);
  const digit = useMemo(() => new Intl.NumberFormat(locale(), { useGrouping: false }), []);

  const submit = async (full: string) => {
    setBusy(true);
    let right: boolean;
    try {
      right = await onComplete(full);
    } catch {
      right = false;
    } finally {
      setBusy(false);
      setPin('');
    }
    if (!right) {
      setShakes((count) => count + 1);
      hapticBuzz([30, 50, 30]);
    }
  };

  // While checking, keys are ignored but stay focusable, so the keyboard keeps its place.
  const press = (value: string) => {
    if (disabled || busy || pin.length >= length) return;
    const next = pin + value;
    setPin(next);
    onInput?.();
    if (next.length === length) void submit(next);
  };

  const erase = () => {
    if (disabled || busy || !pin) return;
    setPin(pin.slice(0, -1));
    onInput?.();
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    // Behind the lock screen (or another modal), this keypad is not the one being used.
    if (root.current?.closest('[inert]')) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    const value = digitOf(event.key);
    if (value) {
      event.preventDefault();
      press(value);
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      erase();
    }
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    document.addEventListener('keydown', listener);
    return () => document.removeEventListener('keydown', listener);
  }, []);

  const key = cn(
    'grid place-items-center rounded-full font-display font-semibold select-none outline-none',
    'focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-40',
    'motion-safe:transition-[transform,background-color] motion-safe:active:scale-95',
    compact ? 'size-16 text-2xl' : 'size-18 text-3xl',
  );

  return (
    <div ref={root} className="flex flex-col items-center">
      <div key={shakes} aria-hidden="true" dir="ltr" className={cn('flex h-6 items-center gap-4', shakes > 0 && 'buzz-shake-soft')}>
        {Array.from({ length }, (_, index) => (
          <span key={index} className={cn(
            'size-3.5 rounded-full border-2 motion-safe:transition-colors',
            index < pin.length ? 'border-foreground bg-foreground' : 'border-muted-foreground/60',
          )} />
        ))}
      </div>
      <span className="sr-only" aria-live="polite">{tf('{n} of {total} digits', { n: pin.length, total: length })}</span>
      <div role="group" aria-label={label} dir="ltr" className={cn('grid grid-cols-3', compact ? 'mt-6 gap-x-5 gap-y-3' : 'mt-8 gap-x-6 gap-y-4')}>
        {DIGITS.map((value) => (
          <button key={value} type="button" disabled={disabled} className={cn(key, 'bg-muted/70 hover:bg-muted')} onClick={() => press(value)}>
            {digit.format(Number(value))}
          </button>
        ))}
        {corner ? (
          <button type="button" aria-label={corner.label} title={corner.label} className={cn(key, 'text-foreground hover:bg-muted/60')} onClick={corner.onClick}>
            {corner.icon}
          </button>
        ) : <span />}
        <button type="button" disabled={disabled} className={cn(key, 'bg-muted/70 hover:bg-muted')} onClick={() => press('0')}>
          {digit.format(0)}
        </button>
        <button type="button" aria-label={t('Delete')} title={t('Delete')} disabled={disabled || !pin}
          className={cn(key, 'text-muted-foreground hover:bg-muted/60 disabled:opacity-0')} onClick={erase}>
          <Delete className="size-7" />
        </button>
      </div>
    </div>
  );
}

/** Log out of every account here, which is the only way past a forgotten PIN. */
export function ForgotPin({ titleId, onBack }: { titleId: string; onBack: () => void }) {
  const { logins, clearLogins } = useNostrLogin();
  const [leaving, setLeaving] = useState(false);

  // Once the accounts are gone: the lock goes too, and the app starts clean, holding nothing of theirs.
  useEffect(() => {
    if (!leaving || logins.length) return;
    void forgetLock().finally(() => window.location.replace('/'));
  }, [leaving, logins.length]);

  return <ForgotPinView titleId={titleId} onBack={onBack} leaving={leaving} onLogout={() => { setLeaving(true); clearLogins(); }} />;
}

/** The same, before the keys are opened: the sealed logins are simply removed. */
function ForgotSealedPin({ titleId, onBack }: { titleId: string; onBack?: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const logout = () => {
    setLeaving(true);
    void forgetLock().finally(() => window.location.replace('/'));
  };
  return <ForgotPinView titleId={titleId} onBack={onBack} leaving={leaving} onLogout={logout} />;
}

function ForgotPinView({ titleId, onBack, leaving, onLogout }: { titleId: string; onBack?: () => void; leaving: boolean; onLogout: () => void }) {
  return (
    <div className="flex w-full max-w-sm flex-col items-center text-center">
      <h1 id={titleId} className="font-display text-2xl font-extrabold">{t('Forgot your PIN?')}</h1>
      <p className="mt-3 text-pretty text-muted-foreground">{t('Log out here to remove the lock. To log back in, you need your secret key.')}</p>
      <div className="mt-8 flex w-full flex-col gap-3">
        <Button variant="destructive" className="h-12 rounded-full text-base" disabled={leaving} onClick={onLogout}>
          {t('Log out')}
        </Button>
        {onBack && <Button variant="ghost" className="h-12 rounded-full text-base" disabled={leaving} onClick={onBack}>{t('Back')}</Button>}
      </div>
    </div>
  );
}

/** The PIN pad with what a lock needs around it: face or fingerprint, wrong PINs and the wait after too many. */
export function PinEntry({ config, biometric = !!config.credential, compact, onPin, onBiometrics, onForgot }: {
  config: LockConfig;
  biometric?: boolean;
  compact?: boolean;
  onPin: (pin: string) => Promise<boolean>;
  onBiometrics: () => Promise<boolean>;
  onForgot: () => void;
}) {
  const [message, setMessage] = useState<string>();
  const [wait, setWait] = useState(pinWait);

  // The face or fingerprint is asked for at once, and again each time the app comes back.
  const askBiometrics = useEffectEvent(onBiometrics);
  useEffect(() => {
    if (!biometric) return;
    const ask = () => {
      if (document.visibilityState === 'visible') void askBiometrics();
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => document.removeEventListener('visibilitychange', ask);
  }, [biometric]);

  // Counts down a wait after too many wrong PINs.
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => {
      const left = pinWait();
      setWait(left);
      if (left <= 0) setMessage(undefined);
    }, Math.min(1000, wait));
    return () => clearTimeout(timer);
  }, [wait]);

  const submit = async (pin: string) => {
    const right = await onPin(pin);
    if (!right) {
      // A wait is said once (screen readers would read a ticking count every second).
      const next = pinWait();
      setWait(next);
      setMessage(next > 0 ? tf('Too many tries. Wait {time}.', { time: waitText(next) }) : t('Wrong PIN'));
    }
    return right;
  };

  const tryBiometrics = async () => {
    if (!await onBiometrics()) setMessage(t('Not recognized. Use your PIN.'));
  };

  return (
    <>
      <PinPad
        length={config.digits}
        compact={compact}
        label={t('PIN')}
        disabled={wait > 0}
        onComplete={submit}
        onInput={() => setMessage(undefined)}
        corner={biometric ? { label: t('Use face or fingerprint'), icon: <Fingerprint className="size-8" />, onClick: () => void tryBiometrics() } : undefined}
      />
      <p role="alert" className="mt-5 min-h-6 text-center text-sm font-medium text-red-700 dark:text-red-400">
        {wait > 0 ? (
          <>
            <span aria-hidden="true">{tf('Too many tries. Wait {time}.', { time: waitText(wait) })}</span>
            <span className="sr-only">{message}</span>
          </>
        ) : message}
      </p>
      <button type="button" className="mt-2 rounded-full px-4 py-2 text-sm text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onClick={onForgot}>
        {t('Forgot PIN?')}
      </button>
    </>
  );
}

/** `sealed`: the keys saved here are still encrypted, so only the PIN or a passkey's secret opens them. */
function LockScreen({ config, sealed = false }: { config: LockConfig; sealed?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [forgot, setForgot] = useState(false);
  const hasPasskey = useSyncExternalStore(keyVault.subscribe, keyVault.hasPasskey, keyVault.hasPasskey);
  const biometric = !!config.credential && (!sealed || hasPasskey);

  // Everything behind the lock is out of reach: not focusable, not clickable, not read out.
  useEffect(() => {
    const overlay = root.current;
    if (!overlay) return;
    const sealed = new Set<Element>();
    const seal = () => {
      for (const child of document.body.children) {
        if (child.contains(overlay) || child.hasAttribute('inert')) continue;
        child.setAttribute('inert', '');
        sealed.add(child);
      }
    };
    seal();
    // Toasts and dialogs that open meanwhile are sealed too.
    const observer = new MutationObserver(seal);
    observer.observe(document.body, { childList: true });
    overlay.focus();
    return () => {
      observer.disconnect();
      for (const child of sealed) child.removeAttribute('inert');
    };
  }, []);

  return (
    <ScrollArea asChild className="overlay-rail pointer-events-auto fixed inset-0 z-[1000]">
      <div ref={root} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        className="flex flex-col items-center overscroll-contain bg-background px-6 pt-[calc(env(safe-area-inset-top)+2rem)] pb-[calc(env(safe-area-inset-bottom)+1.5rem)] outline-none">
        <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 h-80 bg-gradient-to-b from-amber-200/50 to-transparent dark:from-amber-500/10" />
        <div className="relative my-auto flex w-full flex-col items-center py-4">
          <BeeMark className="mb-5 size-16" />
          {forgot ? (sealed ? <ForgotSealedPin titleId={titleId} onBack={() => setForgot(false)} /> : <ForgotPin titleId={titleId} onBack={() => setForgot(false)} />) : (
            <>
              <h1 id={titleId} className="mb-6 font-display text-2xl font-extrabold">{t('Enter PIN')}</h1>
              <PinEntry config={config} biometric={biometric} onPin={unlockWithPin} onBiometrics={unlockWithBiometrics} onForgot={() => setForgot(true)} />
            </>
          )}
        </div>
      </div>
    </ScrollArea>
  );
}

/**
 * The lock screen, over everything (dialogs, toasts, calls) while the app is locked. The app
 * keeps running behind it, so calls and messages go on; nothing of it can be seen or reached.
 */
export function AppLockScreen() {
  const { locked, config } = useAppLock();
  if (!locked || !config) return null;
  return createPortal(<LockScreen config={config} />, document.body);
}

/**
 * While the keys saved here are encrypted and not yet opened, the app can't start: this shows
 * in its place (as the login provider's fallback) until the PIN or face or fingerprint opens them.
 */
export function KeyVaultLockScreen() {
  const { config } = useAppLock();
  const isSealed = useSyncExternalStore(keyVault.subscribe, keyVault.isSealed, keyVault.isSealed);
  const titleId = useId();
  if (!isSealed) return null;
  if (!config) {
    // The lock was removed elsewhere while the keys stayed sealed: logging out is the way on.
    return createPortal(
      <div role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="fixed inset-0 z-[1000] flex flex-col items-center justify-center bg-background px-6">
        <BeeMark className="mb-5 size-16" />
        <ForgotSealedPin titleId={titleId} />
      </div>,
      document.body,
    );
  }
  return createPortal(<LockScreen config={config} sealed />, document.body);
}
