import { Fingerprint, ShieldCheck } from 'lucide-react';
import { useId, useState, useSyncExternalStore } from 'react';

import { PinPad } from '@/components/AppLock';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { useAppLock, useBiometricsAvailable } from '@/hooks/useAppLock';
import { useToast } from '@/hooks/useToast';
import {
  LOCK_AFTER, type LockAfter, type PinLength, pinWait, setBiometrics, setLockAfter, setPin, tryPin, turnOffLock, waitText,
} from '@/lib/appLock';
import { anyLockedChats, subscribeChatLock } from '@/lib/chatLock';
import { t, tf } from '@/lib/i18n';
import { keyVault } from '@/lib/keyVault';

const AFTER_LABELS: Record<LockAfter, string> = {
  0: 'Immediately',
  60: 'After 1 minute',
  300: 'After 5 minutes',
  3600: 'After 1 hour',
};

/**
 * What the PIN dialog is for: turning the lock on, changing the PIN, turning it off, encrypting keys,
 * the first PIN for locked chats, or letting the face or fingerprint open them.
 */
type Mode = 'on' | 'change' | 'off' | 'encrypt' | 'chats' | 'face';
type Step = 'current' | 'new' | 'again' | 'biometrics';

/** The steps of one visit to the PIN dialog. */
export function PinFlow({ mode, canBiometrics, onDone }: { mode: Mode; canBiometrics: boolean; onDone: () => void }) {
  const { config, pin: saved } = useAppLock();
  const { toast } = useToast();
  // Locked chats may already have a PIN: the app lock then takes the same one.
  const [step, setStep] = useState<Step>((mode === 'on' && !saved) || mode === 'chats' ? 'new' : 'current');
  const [digits, setDigits] = useState<PinLength>(saved?.digits ?? 4);
  const [first, setFirst] = useState('');
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  const title: Record<Step, string> = {
    current: t('Enter your PIN'),
    new: mode === 'change' ? t('Choose a new PIN') : t('Choose a PIN'),
    again: t('Enter it again'),
    biometrics: t('Face or fingerprint'),
  };
  const description: Record<Step, string> = {
    current: mode === 'off' ? t('To turn off the lock') : mode === 'on' ? t('To turn on the lock') : mode === 'face' ? t('To use your face or fingerprint') : mode === 'encrypt' ? t('To encrypt your keys') : t('To change it'),
    new: mode === 'chats' || (mode === 'change' && !config) ? t('Asked when you open locked chats') : t('Asked when you open the app'),
    again: t('To make sure'),
    biometrics: t('Unlock without typing the PIN'),
  };

  const finish = (done?: string) => {
    if (done) toast({ title: done });
    onDone();
  };

  const checkCurrent = async (pin: string) => {
    if (!await tryPin(pin)) {
      const wait = pinWait();
      setMessage(wait > 0 ? tf('Too many tries. Wait {time}.', { time: waitText(wait) }) : t('Wrong PIN'));
      return false;
    }
    if (mode === 'off') {
      await turnOffLock();
      finish(t('App lock is off'));
    } else if (mode === 'on') {
      await setPin(pin, digits);
      finish(t('App lock is on'));
    } else if (mode === 'face') {
      setStep('biometrics');
    } else if (mode === 'encrypt') {
      try {
        await keyVault.turnOn(pin);
        finish(t('Encrypted'));
      } catch {
        setMessage(t('Couldn\'t encrypt them'));
      }
    } else {
      setStep('new');
    }
    return true;
  };

  const chooseNew = (pin: string) => {
    setFirst(pin);
    setMessage(undefined);
    setStep('again');
    return true;
  };

  const confirm = async (pin: string) => {
    if (pin !== first) {
      setMessage(t('PINs don\'t match. Try again.'));
      setStep('new');
      return false;
    }
    await setPin(pin, digits, mode === 'chats' || !config && mode === 'change');
    if (mode !== 'change' && canBiometrics) setStep('biometrics');
    else finish(mode === 'change' ? t('PIN changed') : done);
    return true;
  };

  const done = mode === 'on' ? t('App lock is on') : undefined;

  const turnOnBiometrics = async () => {
    setBusy(true);
    try {
      await setBiometrics(true);
      finish(done);
    } catch {
      setBusy(false);
      setMessage(t('Couldn\'t turn it on'));
    }
  };

  const length = step === 'current' ? saved?.digits ?? 4 : digits;
  const onComplete = step === 'current' ? checkCurrent : step === 'new' ? chooseNew : confirm;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title[step]}</DialogTitle>
        <DialogDescription>{description[step]}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col items-center pt-2 pb-6">
        {step === 'biometrics' ? (
          <div className="flex w-full flex-col items-center gap-3">
            <span aria-hidden="true" className="mb-2 grid size-16 place-items-center rounded-full bg-primary/15 text-amber-800 dark:text-amber-300">
              <Fingerprint className="size-8" />
            </span>
            <Button className="h-11 w-full rounded-full" disabled={busy} onClick={() => void turnOnBiometrics()}>{t('Turn on')}</Button>
            <Button variant="ghost" className="h-11 w-full rounded-full" disabled={busy} onClick={() => finish(done)}>{t('Not now')}</Button>
            <p role="alert" className="min-h-5 text-center text-sm font-medium text-red-700 dark:text-red-400">{message}</p>
          </div>
        ) : (
          <>
            <PinPad key={`${step}:${length}`} compact length={length} label={title[step]} onComplete={onComplete} onInput={() => setMessage(undefined)} />
            <p role="alert" className="mt-4 min-h-5 text-center text-sm font-medium text-red-700 dark:text-red-400">{message}</p>
            {step === 'new' && (
              <Button variant="link" className="h-auto py-1 text-muted-foreground" onClick={() => setDigits(digits === 4 ? 6 : 4)}>
                {digits === 4 ? t('Use 6 digits') : t('Use 4 digits')}
              </Button>
            )}
          </>
        )}
      </DialogBody>
    </>
  );
}

/**
 * App lock, in Privacy & safety: a PIN to open the app, and the face or fingerprint where the
 * device can check one. Rows for the Section they sit in.
 */
export function AppLockSetting() {
  const { config, pin } = useAppLock();
  const hasLockedChats = useSyncExternalStore(subscribeChatLock, anyLockedChats, anyLockedChats);
  const encrypted = useSyncExternalStore(keyVault.subscribe, keyVault.isOn, keyVault.isOn);
  const hasPasskey = useSyncExternalStore(keyVault.subscribe, keyVault.hasPasskey, keyVault.hasPasskey);
  const [mode, setMode] = useState<Mode>();
  const canBiometrics = useBiometricsAvailable();
  const { toast } = useToast();
  const lockId = useId();
  const faceId = useId();

  const toggleBiometrics = async (on: boolean) => {
    // It would open the locked chats too: only whoever knows the PIN may turn it on.
    if (on && hasLockedChats) {
      setMode('face');
      return;
    }
    try {
      await setBiometrics(on);
    } catch {
      toast({ title: t('Couldn\'t turn on face or fingerprint') });
    }
  };

  return (
    <>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <label htmlFor={lockId} className="min-w-0 cursor-pointer">
          <span className="block font-medium">{t('App lock')}</span>
          <span className="mt-0.5 block text-sm text-muted-foreground">{t('Ask for a PIN to open the app')}</span>
        </label>
        <Switch id={lockId} checked={!!config} onCheckedChange={(on) => setMode(on ? 'on' : 'off')} />
      </div>

      {pin && (
        <>
          {config && <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
            <span className="min-w-0 font-medium">{t('Lock when away')}</span>
            <Combobox size="sm" align="end" className="w-fit min-w-28 shrink-0 rounded-full" aria-label={t('Lock when away')}
              value={String(config.after)}
              options={LOCK_AFTER.map((seconds) => ({ value: String(seconds), label: t(AFTER_LABELS[seconds]) }))}
              onValueChange={(value) => {
                const after = LOCK_AFTER.find((seconds) => String(seconds) === value);
                if (after !== undefined) setLockAfter(after);
              }} />
          </div>}
          {(canBiometrics || pin.credential) && (
            <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
              <label htmlFor={faceId} className="min-w-0 cursor-pointer">
                <span className="block font-medium">{t('Face or fingerprint')}</span>
                <span className="mt-0.5 block text-sm text-muted-foreground">{t('Unlock without typing the PIN')}</span>
              </label>
              <Switch id={faceId} checked={!!pin.credential} onCheckedChange={(on) => void toggleBiometrics(on)} />
            </div>
          )}
          {config && <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
            <span className="min-w-0">
              <span className="block font-medium">{t('Encrypted on this device')}</span>
              <span className="mt-0.5 block text-sm text-muted-foreground">
                {!encrypted ? t('Keys and messages are not encrypted yet')
                  : hasPasskey ? t('Keys and messages, with your PIN or face or fingerprint') : t('Keys and messages, with your PIN')}
              </span>
            </span>
            {encrypted
              ? <ShieldCheck className="size-5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
              : <Button variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => setMode('encrypt')}>{t('Encrypt')}</Button>}
          </div>}
          <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
            <span className="min-w-0">
              <span className="block font-medium">{config ? t('PIN') : t('PIN for locked chats')}</span>
              <span className="mt-0.5 block text-sm text-muted-foreground">{tf('{n} digits', { n: pin.digits })}</span>
            </span>
            <Button variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => setMode('change')}>{t('Change')}</Button>
          </div>
        </>
      )}

      <Dialog open={!!mode} onOpenChange={(open) => { if (!open) setMode(undefined); }}>
        <DialogContent className="sm:max-w-sm">
          {mode && <PinFlow key={mode} mode={mode} canBiometrics={canBiometrics} onDone={() => setMode(undefined)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
