import { Check, Loader2, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNip05DomainReady } from '@/hooks/useNip05';
import { useToast } from '@/hooks/useToast';
import { checkNip05Name, claimNip05Name, lookupNip05Name, NIP05_DOMAIN, NIP05_NAME_PATTERN, nip05ServiceAvailable, releaseNip05Name } from '@/lib/nip05';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
type Status = { state: 'idle' } | { state: 'checking' } | { state: 'available' } | { state: 'unavailable'; reason: string };

/** "Get a free name@nostr.buzz": pick a name, see if it's free, claim it into the NIP-05 field. */
export function Nip05Claim({ value, onUse }: { value: string; onUse: (nip05: string) => void }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [owned, setOwned] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [status, setStatus] = useState<Status>({ state: 'idle' });
  const [busy, setBusy] = useState(false);
  const pubkey = user?.pubkey;
  const domainReady = useNip05DomainReady();

  // The name this account already holds here, if any.
  useEffect(() => {
    if (!pubkey || !nip05ServiceAvailable()) return;
    const controller = new AbortController();
    lookupNip05Name(pubkey, controller.signal).then(setOwned, () => undefined);
    return () => controller.abort();
  }, [pubkey]);

  // Check the name a moment after typing stops.
  useEffect(() => {
    if (!open || !name) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (!NIP05_NAME_PATTERN.test(name) || /[._-]{2}/.test(name) || /[._-]$/.test(name)) {
        setStatus({ state: 'unavailable', reason: t('Use 2 to 30 letters, numbers, dots, dashes or underscores.') });
        return;
      }
      setStatus({ state: 'checking' });
      checkNip05Name(name, controller.signal).then(
        (result) =>
          setStatus(
            result.available || result.pubkey === pubkey ? { state: 'available' } : { state: 'unavailable', reason: result.reason ?? t('Not available.') },
          ),
        (error: unknown) => {
          if (!controller.signal.aborted) setStatus({ state: 'unavailable', reason: error instanceof Error ? error.message : t('Try again.') });
        },
      );
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [name, open, pubkey]);

  if (!user || !nip05ServiceAvailable() || !domainReady) return null;
  const ownedAddress = owned ? `${owned}@${NIP05_DOMAIN}` : undefined;

  const claim = async () => {
    setBusy(true);
    try {
      const result = await claimNip05Name(user.signer, name);
      setOwned(result.name);
      onUse(result.nip05);
      setOpen(false);
      toast({ title: tf('{address} is yours', { address: result.nip05 }), description: t('Save your profile to show it.') });
    } catch (error) {
      toast({ title: t('Could not claim it'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const release = async () => {
    setBusy(true);
    try {
      await releaseNip05Name(user.signer);
      if (value.trim().toLowerCase() === ownedAddress) onUse('');
      setOwned(null);
      toast({ title: t('Name released') });
    } catch (error) {
      toast({ title: t('Could not release it'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  if (ownedAddress && !open) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-400/10 px-3 py-2.5 text-sm">
        <Sparkles className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span className="min-w-0 flex-1 truncate">
          {t('Yours: {address}').split('{address}')[0]}<span className="font-semibold">{ownedAddress}</span>{t('Yours: {address}').split('{address}')[1]}
        </span>
        {value.trim().toLowerCase() !== ownedAddress && (
          <Button size="sm" variant="outline" className="h-8 rounded-full" onClick={() => onUse(ownedAddress)}>
            {t('Use it')}
          </Button>
        )}
        <Button size="sm" variant="ghost" className="h-8 rounded-full" onClick={() => setOpen(true)}>
          {t('Change')}
        </Button>
        <Button size="sm" variant="ghost" className="h-8 rounded-full text-destructive hover:text-destructive" disabled={busy} onClick={() => void release()}>
          {t('Release')}
        </Button>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2 rounded-xl border border-dashed border-amber-500/50 px-3 py-2.5 text-start text-sm font-medium text-amber-700 transition-colors hover:bg-amber-400/10 dark:text-amber-400"
      >
        <Sparkles className="size-4 shrink-0" /> {tf('Get a free name@{domain}', { domain: NIP05_DOMAIN })}
      </button>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border bg-muted/40 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">{tf('Your {domain} name', { domain: NIP05_DOMAIN })}</span>
        <button type="button" aria-label={t('Close')} onClick={() => setOpen(false)} className="rounded-full p-1 text-muted-foreground hover:bg-accent">
          <X className="size-4" />
        </button>
      </div>
      <div className="flex items-center overflow-hidden rounded-lg border bg-background focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/25">
        <input
          // Opened on purpose to type a name.
          autoFocus
          value={name}
          onChange={(event) => {
            setName(event.target.value.toLowerCase().replace(/\s/g, ''));
            setStatus({ state: 'idle' });
          }}
          maxLength={30}
          dir="ltr"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="yourname"
          aria-label={t('Name')}
          className="min-w-0 flex-1 bg-transparent px-3 py-2 text-base outline-none"
        />
        <span className="shrink-0 border-s bg-muted px-3 py-2 text-sm text-muted-foreground" dir="ltr">
          @{NIP05_DOMAIN}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <p
          role="status"
          className={cn(
            'flex min-w-0 items-center gap-1 text-xs',
            status.state === 'available' ? 'text-emerald-600 dark:text-emerald-400' : status.state === 'unavailable' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {status.state === 'checking' && <Loader2 className="size-3.5 animate-spin" />}
          {status.state === 'available' && <Check className="size-3.5" />}
          {status.state === 'checking'
            ? t('Checking…')
            : status.state === 'available'
              ? t('Available')
              : status.state === 'unavailable'
                ? status.reason
                : t('Letters, numbers, dots, dashes, underscores.')}
        </p>
        <Button size="sm" className="shrink-0 rounded-full px-4 font-bold" disabled={status.state !== 'available' || busy} onClick={() => void claim()}>
          {busy && <Loader2 className="animate-spin" />} {t('Claim')}
        </Button>
      </div>
    </div>
  );
}
