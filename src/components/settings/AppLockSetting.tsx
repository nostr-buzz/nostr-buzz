import { Fingerprint, ShieldCheck } from 'lucide-react';
import { useEffect, useId, useState, useSyncExternalStore } from 'react';

import { PinPad } from '@/components/AppLock';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useAppLock } from '@/hooks/useAppLock';
import { useToast } from '@/hooks/useToast';
import {
  biometricsAvailable, checkPin, LOCK_AFTER, type LockAfter, type PinLength, setBiometrics, setLockAfter, setPin, turnOffLock,
} from '@/lib/appLock';
import { t, tf } from '@/lib/i18n';
import { keyVault } from '@/lib/keyVault';

const AFTER_LABELS: Record<LockAfter, string> = {
  0: 'Immediately',
  60: 'After 1 minute',
  300: 'After 5 minutes',
  3600: 'After 1 hour',
};

/** What the PIN dialog is for: turning the lock on, changing the PIN, turning it off, or encrypting keys. */
type Mode = 'on' | 'change' | 'off' | 'encrypt';
type Step = 'current' | 'new' | 'again' | 'biometrics';

function useBiometricsAvailable() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let live = true;
    void biometricsAvailable().then((yes) => {
      if (live) setAvailable(yes);
    });
    return () => { live = false; };
  }, []);
  return available;
}

/** The steps of one visit to the PIN dialog. */
function PinFlow({ mode, canBiometrics, onDone }: { mode: Mode; canBiometrics: boolean; onDone: () => void }) {
  const { config } = useAppLock();
  const { toast } = useToast();
  const [step, setStep] = useState<Step>(mode === 'on' ? 'new' : 'current');
  const [digits, setDigits] = useState<PinLength>(config?.digits ?? 4);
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
    current: mode === 'off' ? t('To turn off the lock') : mode === 'encrypt' ? t('To encrypt your keys') : t('To change it'),
    new: t('Asked when you open the app'),
    again: t('To make sure'),
    biometrics: t('Unlock without typing the PIN'),
  };

  const finish = (done: string) => {
    toast({ title: done });
    onDone();
  };

  const checkCurrent = async (pin: string) => {
    if (!await checkPin(pin)) {
      setMessage(t('Wrong PIN'));
      return false;
    }
    if (mode === 'off') {
      turnOffLock();
      finish(t('App lock is off'));
    } else if (mode === 'encrypt') {
      try {
        await keyVault.turnOn(pin);
        finish(t('Keys encrypted'));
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
    await setPin(pin, digits);
    if (mode === 'on' && canBiometrics) setStep('biometrics');
    else finish(mode === 'on' ? t('App lock is on') : t('PIN changed'));
    return true;
  };

  const turnOnBiometrics = async () => {
    setBusy(true);
    try {
      await setBiometrics(true);
      finish(t('App lock is on'));
    } catch {
      setBusy(false);
      setMessage(t('Couldn\'t turn it on'));
    }
  };

  const length = step === 'current' ? config?.digits ?? 4 : digits;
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
            <Button variant="ghost" className="h-11 w-full rounded-full" disabled={busy} onClick={() => finish(t('App lock is on'))}>{t('Not now')}</Button>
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
  const { config } = useAppLock();
  useSyncExternalStore(keyVault.subscribe, keyVault.version, keyVault.version);
  const encrypted = keyVault.isOn();
  const [mode, setMode] = useState<Mode>();
  const canBiometrics = useBiometricsAvailable();
  const { toast } = useToast();
  const lockId = useId();
  const faceId = useId();

  const toggleBiometrics = async (on: boolean) => {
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

      {config && (
        <>
          <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
            <span className="min-w-0 font-medium">{t('Lock when away')}</span>
            <Select value={String(config.after)} onValueChange={(value) => {
              const after = LOCK_AFTER.find((seconds) => String(seconds) === value);
              if (after !== undefined) setLockAfter(after);
            }}>
              <SelectTrigger className="min-w-28 shrink-0 rounded-full" aria-label={t('Lock when away')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {LOCK_AFTER.map((seconds) => (
                  <SelectItem key={seconds} value={String(seconds)}>{t(AFTER_LABELS[seconds])}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {(canBiometrics || config.credential) && (
            <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
              <label htmlFor={faceId} className="min-w-0 cursor-pointer">
                <span className="block font-medium">{t('Face or fingerprint')}</span>
                <span className="mt-0.5 block text-sm text-muted-foreground">{t('Unlock without typing the PIN')}</span>
              </label>
              <Switch id={faceId} checked={!!config.credential} onCheckedChange={(on) => void toggleBiometrics(on)} />
            </div>
          )}
          <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
            <span className="min-w-0">
              <span className="block font-medium">{t('Encrypted keys')}</span>
              <span className="mt-0.5 block text-sm text-muted-foreground">
                {!encrypted ? t('Keys here are not encrypted yet')
                  : keyVault.hasPasskey() ? t('With your PIN or face or fingerprint') : t('With your PIN')}
              </span>
            </span>
            {encrypted
              ? <ShieldCheck className="size-5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
              : <Button variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => setMode('encrypt')}>{t('Encrypt')}</Button>}
          </div>
          <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
            <span className="min-w-0">
              <span className="block font-medium">{t('PIN')}</span>
              <span className="mt-0.5 block text-sm text-muted-foreground">{tf('{n} digits', { n: config.digits })}</span>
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
