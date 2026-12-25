import { nip19 } from 'nostr-tools';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, Check, Copy, Eye, Loader2, Pencil, ShieldAlert, Trash2, UserRound, X, Zap } from 'lucide-react';
import { type ComponentType, type ReactNode, useEffect, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLoggedInAccounts } from '@/hooks/useLoggedInAccounts';
import { nip05Owner } from '@/lib/nip05';
import { useToast } from '@/hooks/useToast';
import { useUpdateProfile } from '@/hooks/useUpdateProfile';
import { useWallet } from '@/hooks/useWallet';
import type { LightningAddressService, WalletBackend } from '@/lib/wallet/types';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
async function copyText(value: string, toast: ReturnType<typeof useToast>['toast'], label: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast({ title: label });
  } catch {
    toast({ title: t('Could not copy'), variant: 'destructive' });
  }
}

function Point({ icon: Icon, title, children }: { icon: ComponentType<{ className?: string }>; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber-400/15 text-amber-600 dark:text-amber-400">
        <Icon className="size-5" />
      </span>
      <span className="min-w-0">
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-muted-foreground">{children}</span>
      </span>
    </li>
  );
}

/** The 12 words, numbered, hidden until the user asks to see them. */
function PhraseGrid({ words }: { words: string[] }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <ol className={cn('grid grid-cols-3 gap-2 transition', !shown && 'pointer-events-none blur-md select-none')} aria-hidden={!shown}>
        {words.map((word, index) => (
          <li key={index} className="flex min-w-0 items-baseline gap-1.5 rounded-lg border bg-muted/40 px-2 py-2">
            <span className="w-5 shrink-0 text-end text-xs text-muted-foreground tabular-nums">{index + 1}</span>
            <span className="truncate font-mono text-sm font-semibold" dir="ltr">
              {shown ? word : '••••'}
            </span>
          </li>
        ))}
      </ol>
      {!shown && (
        <button
          type="button"
          onClick={() => setShown(true)}
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-xl bg-background/40 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Eye className="size-5" />
          {t('Tap to show')}
        </button>
      )}
    </div>
  );
}

/** Create the built-in wallet: what it is, then the recovery phrase to write down. */
export function CreateSparkDialog({ open, onOpenChange, onReviewReceiving }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReviewReceiving: (wallet: WalletBackend) => void;
}) {
  const { createSpark } = useWallet();
  const { toast } = useToast();
  const switchId = useId();
  const [words, setWords] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [offlineReceiving, setOfflineReceiving] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const reset = () => {
    setWords([]);
    setSaved(false);
    setOfflineReceiving(true);
    setError(undefined);
  };

  const close = (value: boolean) => {
    if (busy) return;
    onOpenChange(value);
    if (!value) reset();
  };

  const newPhrase = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const { generateSeedWords } = await import('nostr-tools/nip06');
      setWords(generateSeedWords().split(' '));
    } catch {
      setError(t('Could not prepare the recovery phrase. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    if (!saved || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const wallet = await createSpark(words.join(' '));
      if (offlineReceiving) onReviewReceiving(wallet);
      else toast({ title: t('Your wallet is ready ⚡') });
      onOpenChange(false);
      reset();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Could not create the wallet.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        {words.length === 0 ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('Create a wallet')}</DialogTitle>
              <DialogDescription>{t('A Bitcoin wallet that lives in nostr.buzz.')}</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <ul className="space-y-4">
                <Point icon={Zap} title={t('Instant and cheap')}>
                  {t('Lightning and Spark, straight from your phone.')}
                </Point>
                <Point icon={ShieldAlert} title={t('12 words back it up')}>
                  {t('Write them down. They are the only way back in.')}
                </Point>
              </ul>
              {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
            </DialogBody>
            <DialogFooter>
              <Button className="h-11 w-full rounded-full font-bold" disabled={busy} onClick={() => void newPhrase()}>
                {t('Continue to recovery phrase')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('Your recovery phrase')}</DialogTitle>
              <DialogDescription>{t('Write these words down in order. Anyone with them can take your sats.')}</DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-4">
              <PhraseGrid words={words} />
              <Button variant="ghost" size="sm" className="self-start rounded-full" onClick={() => void copyText(words.join(' '), toast, t('Phrase copied'))}>
                <Copy /> {t('Copy')}
              </Button>
              <div className="flex items-start gap-3 rounded-xl border p-3">
                <Switch id={switchId} checked={saved} disabled={busy} onCheckedChange={setSaved} className="mt-0.5" />
                <Label htmlFor={switchId} className="text-sm leading-snug font-normal">
                  {tf('I wrote down these {n} words and keep them safe.', { n: words.length })}
                </Label>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
                <Label htmlFor={switchId + '-offline'}>{t('Offline receiving')}</Label>
                <Switch id={switchId + '-offline'} checked={offlineReceiving} onCheckedChange={setOfflineReceiving} disabled={busy} />
              </div>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </DialogBody>
            <DialogFooter>
              <Button className="h-11 w-full rounded-full font-bold" disabled={!saved || busy} onClick={() => void finish()}>
                {busy && <Loader2 className="motion-safe:animate-spin" />}
                {busy ? t('Setting up…') : offlineReceiving ? t('Create wallet and review key access') : t('Create wallet')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Bring a built-in wallet back with its recovery phrase. */
export function RestoreSparkDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { createSpark } = useWallet();
  const { toast } = useToast();
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const count = phrase.trim() ? phrase.trim().split(/\s+/).length : 0;

  const close = (value: boolean) => {
    if (busy) return;
    onOpenChange(value);
    if (!value) {
      setPhrase('');
      setError(undefined);
    }
  };

  const restore = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await createSpark(phrase);
      toast({ title: t('Wallet restored') });
      onOpenChange(false);
      setPhrase('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Could not restore the wallet.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Restore a wallet')}</DialogTitle>
          <DialogDescription>{t('Type your 12 or 24 words, in order, with a space between them.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <Textarea
            value={phrase}
            onChange={(event) => setPhrase(event.target.value)}
            rows={4}
            dir="ltr"
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            placeholder={t('word word word …')}
            aria-label={t('Recovery phrase')}
            aria-invalid={!!error}
            className="font-mono"
          />
          <p className="-mt-2 text-xs text-muted-foreground tabular-nums">{tf('{n} words', { n: count })}</p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button className="h-11 w-full rounded-full font-bold" disabled={(count !== 12 && count !== 24) || busy} onClick={() => void restore()}>
            {busy && <Loader2 className="motion-safe:animate-spin" />}
            {busy ? t('Restoring…') : t('Restore')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Shows the built-in wallet's recovery phrase, for a backup. */
export function RecoveryPhraseDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { recoveryPhrase } = useWallet();
  const { toast } = useToast();
  // Kept only while the dialog is open, never in a shared cache.
  const [phrase, setPhrase] = useState<{ words?: string[]; error?: string }>({});

  useEffect(() => {
    if (!open) return;
    let stopped = false;
    recoveryPhrase().then(
      (value) => !stopped && setPhrase({ words: value.split(' ') }),
      (error: unknown) => !stopped && setPhrase({ error: error instanceof Error ? error.message : t('Could not unlock it.') }),
    );
    return () => {
      stopped = true;
      setPhrase({});
    };
  }, [open, recoveryPhrase]);
  const words = phrase.words ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Recovery phrase')}</DialogTitle>
          <DialogDescription>{t('Only look at this in private. Anyone with these words can take your sats.')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {phrase.error ? (
            <p role="alert" className="text-sm text-destructive">{phrase.error}</p>
          ) : !phrase.words ? (
            <div className="flex justify-center py-8">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : <PhraseGrid words={words} />}
        </DialogBody>
        {phrase.words && !phrase.error && (
          <DialogFooter>
            <Button variant="outline" className="rounded-full" onClick={() => void copyText(words.join(' '), toast, t('Phrase copied'))}>
              <Copy /> {t('Copy')}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

const USERNAME = /^[a-z0-9][a-z0-9._-]{0,28}[a-z0-9]$/;

/** A starting suggestion from the profile name: "Milad R." → "miladr". */
function suggestUsername(name: unknown): string {
  if (typeof name !== 'string') return '';
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 24);
}

/** The wallet's Lightning address: get one, put it on the profile, or remove it. */
/** The start and end of a key's npub: enough to compare two accounts by eye. */
function shortNpub(pubkey: string): string {
  const npub = nip19.npubEncode(pubkey);
  return `${npub.slice(0, 12)}…${npub.slice(-6)}`;
}

export function LightningAddressDialog({
  open,
  onOpenChange,
  addresses,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  addresses: LightningAddressService;
}) {
  const { user, metadata } = useCurrentUser();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const updateProfile = useUpdateProfile();
  const addressKey = ['wallet', 'address', user?.pubkey, 'spark'];
  const ownedKey = ['wallet', 'owned-name', user?.pubkey];
  const address = useQuery({ queryKey: addressKey, queryFn: () => addresses.get().then((value) => value ?? null), enabled: open, retry: false });
  // The name@nostr.buzz this account already holds becomes its Lightning address.
  const owned = useQuery({ queryKey: ownedKey, queryFn: () => addresses.ownedName().then((value) => value ?? null), enabled: open, retry: false });
  const ownedName = owned.data ?? undefined;
  const [name, setName] = useState(() => suggestUsername(metadata?.name));
  const [free, setFree] = useState<'idle' | 'checking' | 'yes' | 'no' | 'invalid' | 'error'>('idle');
  const [editing, setEditing] = useState<string>();
  const [editError, setEditError] = useState('');
  const [busy, setBusy] = useState<'register' | 'rename' | 'profile' | 'remove' | null>(null);
  const current = address.data ?? undefined;
  const readElsewhere = addresses.linkedElsewhere;
  const elsewhere = useQuery({
    queryKey: ['wallet', 'address-elsewhere', user?.pubkey, 'spark'],
    queryFn: readElsewhere ? async () => (await readElsewhere())[0] ?? null : skipToken,
    enabled: open && address.data === null && !!readElsewhere, staleTime: 5 * 60_000, retry: 1,
  });
  const linked = !current && elsewhere.data ? elsewhere.data : undefined;
  // Whose address it is, so two accounts with the same name and picture can be told apart.
  const owner = useQuery({
    queryKey: ['nip05-owner', linked ?? ''], queryFn: linked ? () => nip05Owner(linked) : skipToken, staleTime: 5 * 60_000, retry: 1,
  });
  const accounts = useLoggedInAccounts();
  const ownerLogin = accounts.authors.find(account => account.pubkey === owner.data);
  /** Chosen to claim a second address for this account, next to the one another account linked. */
  const [ownAddress, setOwnAddress] = useState(false);
  // A failed lookup is not "no address": offering the claim form then would be wrong.
  const lookupFailed = address.isError || (owned.isError && !ownedName);
  const onProfile = !!current && metadata?.lud16?.toLowerCase() === current.toLowerCase();

  // Check the name a moment after typing stops.
  useEffect(() => {
    if (!open || (!editing && (current || ownedName)) || lookupFailed || !name || editing === `${name}@${addresses.domain}`) return;
    let stopped = false;
    const timer = setTimeout(() => {
      if (!USERNAME.test(name) || /[._-]{2}/.test(name)) {
        setFree('invalid');
        return;
      }
      setFree('checking');
      addresses.available(name).then(
        (yes) => !stopped && setFree(yes ? 'yes' : 'no'),
        () => !stopped && setFree('error'),
      );
    }, 400);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [name, open, current, ownedName, lookupFailed, addresses, editing]);

  const putOnProfile = async (value: string) => {
    setBusy('profile');
    try {
      // Only the separately registered identity can fill the verified name on a profile.
      await updateProfile({ lud16: value, ...(!metadata?.nip05 && ownedName ? { nip05: `${ownedName}@${addresses.domain}` } : {}) });
      toast({ title: t('Zaps now come to this wallet') });
    } catch (reason) {
      toast({ title: t('Could not update your profile'), description: reason instanceof Error ? reason.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const register = async () => {
    setBusy('register');
    try {
      const value = await addresses.register(ownedName ?? name);
      queryClient.setQueryData(addressKey, value);
      queryClient.setQueryData(ownedKey, ownedName ?? name);
      toast({ title: tf('{address} is yours', { address: value }), description: t('Ready for payments in a few minutes.') });
    } catch (reason) {
      toast({ title: t('Could not get this address'), description: reason instanceof Error ? reason.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const rename = async () => {
    if (!editing || free !== 'yes' || busy) return;
    setBusy('rename');
    setEditError('');
    try {
      const value = await addresses.rename(editing.split('@')[0], name);
      await queryClient.cancelQueries({ queryKey: addressKey, exact: true });
      queryClient.setQueryData(addressKey, value);
      setEditing(undefined);
      if (onProfile) {
        try {
          await updateProfile({ lud16: value });
        } catch {
          toast({ title: t('Address saved. Use it on your profile to update your zap address.'), variant: 'destructive' });
          return;
        }
      }
      toast({ title: t('Lightning address updated') });
    } catch (reason) {
      setEditError(reason instanceof Error ? t(reason.message) : t('Could not update your address.'));
      void address.refetch();
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('remove');
    try {
      await addresses.remove();
    } catch (reason) {
      toast({ title: t('Could not remove it'), description: reason instanceof Error ? reason.message : undefined, variant: 'destructive' });
      setBusy(null);
      return;
    }
    queryClient.setQueryData(addressKey, null);
    setFree('idle');
    try {
      // The address no longer works, so take it off the profile too.
      if (onProfile) await updateProfile({ lud16: undefined });
      toast({ title: t('Lightning address turned off') });
    } catch (reason) {
      toast({
        title: t('Address removed, but your profile still shows it'),
        description: reason instanceof Error ? reason.message : t('Edit your profile to remove it.'),
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? t('Edit Lightning address') : t('Lightning address')}</DialogTitle>
          <DialogDescription>{editing ? t('Share the new address for future payments. Your previous address will stop receiving payments.') : t('Your name for receiving sats and zaps.')}</DialogDescription>
        </DialogHeader>

        {address.isLoading || owned.isLoading || elsewhere.isLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : current && !editing ? (
          <>
            <DialogBody className="space-y-3">
              <button
                type="button"
                onClick={() => void copyText(current, toast, t('Address copied'))}
                className="flex w-full items-center gap-3 rounded-xl border bg-muted/40 px-3 py-3 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Zap className="size-5 shrink-0 fill-amber-400 text-amber-500" />
                <span className="min-w-0 flex-1 truncate font-semibold" dir="ltr">
                  {current}
                </span>
                <Copy className="size-4 shrink-0 text-muted-foreground" />
              </button>
              {onProfile && (
                <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400">
                  <Check className="size-4" /> {t('On your profile. Zaps come here.')}
                </p>
              )}
            </DialogBody>
            <DialogFooter className="flex-col sm:flex-col">
              <Button variant="outline" className="h-11 w-full rounded-full" disabled={!!busy} onClick={() => {
                setName(current.split('@')[0]);
                setEditing(current);
                setFree('idle');
                setEditError('');
              }}>
                <Pencil /> {t('Edit address')}
              </Button>
              {!onProfile && (
                <Button className="h-11 w-full rounded-full font-bold" disabled={!!busy} onClick={() => void putOnProfile(current)}>
                  {busy === 'profile' ? <Loader2 className="motion-safe:animate-spin" /> : <UserRound />} {t('Use on my profile')}
                </Button>
              )}
              <Button variant="ghost" className="w-full rounded-full text-destructive hover:text-destructive" disabled={!!busy} onClick={() => void remove()}>
                {busy === 'remove' ? <Loader2 className="motion-safe:animate-spin" /> : <Trash2 />} {t('Turn off')}
              </Button>
            </DialogFooter>
          </>
        ) : linked && !ownAddress && !editing ? (
          <>
            <DialogBody className="space-y-3">
              <button
                type="button"
                onClick={() => void copyText(linked, toast, t('Address copied'))}
                className="flex w-full items-center gap-3 rounded-xl border bg-muted/40 px-3 py-3 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Zap className="size-5 shrink-0 fill-amber-400 text-amber-500" />
                <span className="min-w-0 flex-1 overflow-hidden font-semibold text-ellipsis whitespace-nowrap" dir="ltr">{linked}</span>
                <Copy className="size-4 shrink-0 text-muted-foreground" />
              </button>
              <p role="status" className="text-sm text-muted-foreground">
                {t('This address pays this wallet. It belongs to another account: log in with that account to change it.')}
              </p>
              {owner.data && (
                <div className="flex items-center gap-3 rounded-xl border px-3 py-2">
                  <UserAvatar pubkey={owner.data} className="size-9 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="overflow-hidden text-sm font-semibold text-ellipsis whitespace-nowrap"><AuthorName pubkey={owner.data} /></p>
                    <p dir="ltr" className="overflow-hidden font-mono text-xs text-muted-foreground text-ellipsis whitespace-nowrap">{shortNpub(owner.data)}</p>
                  </div>
                </div>
              )}
              {user && <p dir="ltr" className="text-xs text-muted-foreground">{t('You are using')} <span className="font-mono">{shortNpub(user.pubkey)}</span></p>}
            </DialogBody>
            <DialogFooter className="flex-col sm:flex-col">
              {ownerLogin && (
                <Button className="h-11 w-full rounded-full font-bold" onClick={() => { accounts.setLogin(ownerLogin.id); onOpenChange(false); }}>
                  <UserRound /> {t('Switch to this account')}
                </Button>
              )}
              <Button variant="outline" className="h-11 w-full rounded-full" onClick={() => setOwnAddress(true)}>
                {t('Get another address')}
              </Button>
            </DialogFooter>
          </>
        ) : lookupFailed ? (
          <>
            <DialogBody>
              <p role="alert" className="text-sm text-destructive">{t('Could not load your address.')}</p>
            </DialogBody>
            <DialogFooter>
              <Button
                variant="outline"
                className="h-11 w-full rounded-full"
                disabled={address.isFetching || owned.isFetching}
                onClick={() => {
                  if (address.isError) void address.refetch();
                  if (owned.isError) void owned.refetch();
                }}
              >
                {t('Retry')}
              </Button>
            </DialogFooter>
          </>
        ) : ownedName && !editing ? (
          <>
            <DialogBody className="space-y-3">
              <p className="flex items-center gap-3 rounded-xl border bg-muted/40 px-3 py-3 font-semibold" dir="ltr">
                <AtSign className="size-5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">
                  {ownedName}@{addresses.domain}
                </span>
              </p>
              <p className="text-sm text-muted-foreground">{t('Receive sats and zaps with the name you already have.')}</p>
            </DialogBody>
            <DialogFooter>
              <Button className="h-11 w-full rounded-full font-bold" disabled={!!busy} onClick={() => void register()}>
                {busy === 'register' ? <Loader2 className="motion-safe:animate-spin" /> : <Zap />} {t('Turn on')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogBody className="space-y-3">
              <div className="flex h-12 items-center rounded-xl border bg-background pe-3 focus-within:ring-2 focus-within:ring-ring" dir="ltr">
                <AtSign className="ms-3 size-4 shrink-0 text-muted-foreground" />
                <Input
                  value={name}
                  disabled={!!busy}
                  onChange={(event) => {
                    setFree('idle');
                    setEditError('');
                    setName(event.target.value.toLowerCase().replace(/\s/g, '').slice(0, 30));
                  }}
                  aria-label={t('Name')}
                  placeholder="name"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-full min-w-0 flex-1 border-0 bg-transparent px-2 text-base shadow-none focus-visible:ring-0 dark:bg-transparent"
                />
                <span className="shrink-0 text-sm text-muted-foreground">@{addresses.domain}</span>
              </div>
              <p
                className={cn(
                  'flex min-h-5 items-center gap-1.5 text-sm',
                  free === 'yes' ? 'text-emerald-700 dark:text-emerald-400' : free === 'no' || free === 'invalid' || free === 'error' ? 'text-destructive' : 'text-muted-foreground',
                )}
                aria-live="polite"
              >
                {free === 'checking' && (
                  <>
                    <Loader2 className="size-4 motion-safe:animate-spin" /> {t('Checking…')}
                  </>
                )}
                {free === 'yes' && (
                  <>
                    <Check className="size-4" /> {t('Available')}
                  </>
                )}
                {free === 'no' && (
                  <>
                    <X className="size-4" /> {t('Taken. Try another.')}
                  </>
                )}
                {free === 'error' && t('Could not check. Try again.')}
                {free === 'invalid' && t('Use 2 to 30 letters, numbers, dots, dashes or underscores.')}
              </p>
              {editError && <p role="alert" className="text-sm text-destructive">{editError}</p>}
            </DialogBody>
            <DialogFooter>
              {editing && <Button variant="outline" className="h-11 rounded-full" disabled={!!busy} onClick={() => setEditing(undefined)}>{t('Cancel')}</Button>}
              <Button className="h-11 flex-1 rounded-full font-bold" disabled={free !== 'yes' || !USERNAME.test(name) || !!busy || (!!editing && current !== editing)} onClick={() => void (editing ? rename() : register())}>
                {busy && <Loader2 className="motion-safe:animate-spin" />} {editing ? t('Save address') : name ? tf('Get {address}', { address: `${name}@${addresses.domain}` }) : t('Get address')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
