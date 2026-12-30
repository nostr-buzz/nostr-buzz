import { NSecSigner } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, Check, Copy, Download, Eye, EyeOff, Globe, KeyRound, Loader2, ShieldAlert, X } from 'lucide-react';
import { getPublicKey, nip19 } from 'nostr-tools';
import { type ChangeEvent, type Dispatch, type FormEvent, type SetStateAction, useEffect, useMemo, useRef, useState } from 'react';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { DialogBody, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useLoginActions } from '@/hooks/useLoginActions';
import { toast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { openPhoto } from '@/lib/media/compress';
import { withClientTag } from '@/lib/clientTag';
import { DEFAULT_INBOX_RELAYS, DISCOVERY_RELAYS } from '@/lib/dm/relays';
import { t } from '@/lib/i18n';
import { downloadKeyFile, markKeySaved } from '@/lib/keyBackup';
import { sanitizeUrl } from '@/lib/sanitize';
import { countInvite, openInvite, planGreeting } from '@/lib/invites';
import { askForWelcome } from '@/lib/social/interests';
import { cn } from '@/lib/utils';

export interface NewProfile {
  name: string;
  about: string;
  /** The uploaded picture's address. */
  picture: string;
  /** Follow whoever sent the invite, and say hello. Only asked when there is one. */
  connect: boolean;
}

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** Step one of joining: a name, a photo and a line about you. All optional, all public. */
export function ProfileStep({ secret, profile, onChange, onNext }: {
  secret: Uint8Array;
  profile: NewProfile;
  onChange: Dispatch<SetStateAction<NewProfile>>;
  onNext(): void;
}) {
  // The account isn't logged in yet: its own new key signs the photo upload.
  const signer = useMemo(() => new NSecSigner(secret), [secret]);
  const { mutateAsync: upload, isPending: uploading } = useUploadFile({ signer, timeoutMs: 60_000 });
  const fileRef = useRef<HTMLInputElement>(null);
  // The chosen photo shows from memory at once, while it uploads.
  const [preview, setPreview] = useState<string>();
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen) return;
    const file = await openPhoto(chosen);
    if (!file.type.startsWith('image/')) {
      toast({ title: t('Please select an image.'), variant: 'destructive' });
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      toast({ title: t('Image too large (max 5MB).'), variant: 'destructive' });
      return;
    }
    setPreview(URL.createObjectURL(file));
    try {
      const url = sanitizeUrl((await upload(file))[0]?.[1]);
      if (!url) throw new Error('No address');
      onChange((current) => ({ ...current, picture: url }));
    } catch {
      setPreview(undefined);
      onChange((current) => ({ ...current, picture: '' }));
      toast({ title: t('Upload failed.'), variant: 'destructive' });
    }
  };

  const [inviter] = useState(() => openInvite()?.pubkey);

  const removePhoto = () => {
    setPreview(undefined);
    onChange((current) => ({ ...current, picture: '' }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!uploading) onNext();
  };

  const initial = profile.name.trim().charAt(0).toUpperCase();
  const [before, after] = t('Connect with {name}').split('{name}');

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4">
      <DialogBody className="space-y-5 pt-2">
        {inviter && (
          <label className="flex cursor-pointer items-center gap-3 rounded-2xl border bg-card p-3">
            <UserAvatar pubkey={inviter} className="size-11 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold" dir="auto">{before}<AuthorName pubkey={inviter} />{after}</span>
              <span className="block text-sm text-muted-foreground">{t('Follow and say hello')}</span>
            </span>
            <Switch checked={profile.connect} onCheckedChange={(connect) => onChange((current) => ({ ...current, connect }))} />
          </label>
        )}
        <div className="flex flex-col items-center gap-2">
          <div className="relative">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              aria-label={preview ? t('Change photo') : t('Add a photo')}
              className="group relative block rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <Avatar className="size-24 ring-1 ring-border">
                {preview && <AvatarImage src={preview} alt="" className="object-cover" />}
                <AvatarFallback className="bg-primary/10 font-display text-3xl font-bold text-amber-700 dark:text-amber-300">
                  {initial || <Camera aria-hidden="true" className="size-8 opacity-70" />}
                </AvatarFallback>
              </Avatar>
              {uploading && (
                <span className="absolute inset-0 grid place-items-center rounded-full bg-black/40 text-white">
                  <Loader2 aria-hidden="true" className="size-6 animate-spin" />
                </span>
              )}
              <span aria-hidden="true" className="absolute -end-0.5 bottom-0 grid size-8 place-items-center rounded-full bg-primary text-primary-foreground ring-4 ring-background motion-safe:transition-transform group-hover:scale-110">
                <Camera className="size-4" />
              </span>
            </button>
            {preview && !uploading && (
              <button
                type="button"
                onClick={removePhoto}
                aria-label={t('Remove photo')}
                className="absolute -start-1 top-0 grid size-7 place-items-center rounded-full bg-muted text-muted-foreground ring-4 ring-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*,.heic,.heif" hidden onChange={(event) => void pick(event)} />
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {uploading ? t('Uploading…') : preview ? t('Looking good!') : t('Add a photo')}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="signup-name">{t('Name')}</Label>
          <Input
            id="signup-name"
            value={profile.name}
            onChange={(event) => onChange((current) => ({ ...current, name: event.target.value }))}
            placeholder={t('What should people call you?')}
            maxLength={64}
            autoComplete="nickname"
            enterKeyHint="next"
            dir="auto"
            className="h-12 rounded-xl text-base"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="signup-about">
            {t('Bio')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span>
          </Label>
          <Textarea
            id="signup-about"
            value={profile.about}
            onChange={(event) => onChange((current) => ({ ...current, about: event.target.value }))}
            placeholder={t('A little about you…')}
            maxLength={280}
            rows={2}
            dir="auto"
            className="resize-none rounded-xl text-base"
          />
        </div>

        <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <Globe aria-hidden="true" className="size-3.5 shrink-0" />
          {t('Your profile is public. Change it anytime.')}
        </p>
      </DialogBody>

      <DialogFooter>
        <Button type="submit" disabled={uploading} className="h-12 w-full rounded-full text-base">
          {t('Continue')}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Minimal shape of the Credential Management API's password credential (Chromium only). */
type PasswordCredentialConstructor = new (data: { id: string; password: string; name?: string }) => Credential;

function passwordCredential(): PasswordCredentialConstructor | undefined {
  const value: unknown = (window as unknown as { PasswordCredential?: unknown }).PasswordCredential;
  return typeof value === 'function' && typeof navigator.credentials?.store === 'function'
    ? value as PasswordCredentialConstructor
    : undefined;
}

type Kept = 'copied' | 'downloaded' | 'stored';

/**
 * Step two: keep a copy of the new key, then create the account. Nothing is logged in until the
 * end, so the dialog stays open on pages that change once someone logs in.
 */
export function KeyStep({ secret, profile, onDone }: {
  secret: Uint8Array;
  profile: NewProfile;
  onDone(): void;
}) {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const login = useLoginActions();
  const nsec = useMemo(() => nip19.nsecEncode(secret), [secret]);
  const pubkey = useMemo(() => getPublicKey(secret), [secret]);
  const npub = useMemo(() => nip19.npubEncode(pubkey), [pubkey]);
  const [revealed, setRevealed] = useState(false);
  const [kept, setKept] = useState<Kept[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [Credential] = useState(passwordCredential);

  const keep = (how: Kept) => setKept((current) => current.includes(how) ? current : [...current, how]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(nsec);
      keep('copied');
      toast({ title: t('Key copied'), description: t('Paste it somewhere private.') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  const download = () => {
    try {
      downloadKeyFile(nsec);
      keep('downloaded');
    } catch {
      toast({ title: t('Download failed'), description: t('Could not download the key file. Please copy it manually.'), variant: 'destructive' });
    }
  };

  const store = async () => {
    if (!Credential) return;
    try {
      await navigator.credentials.store(new Credential({ id: npub, password: nsec, name: profile.name.trim() || 'nostr.buzz' }));
      keep('stored');
    } catch {
      toast({ title: t('Could not save it'), variant: 'destructive' });
    }
  };

  const finish = async (event: FormEvent) => {
    event.preventDefault();
    if (!confirmed || busy) return;
    setBusy(true);
    askForWelcome(pubkey);

    const metadata: Record<string, string> = {};
    const name = profile.name.trim();
    const about = profile.about.trim();
    if (name) metadata.name = name;
    if (about) metadata.about = about;
    if (profile.picture) metadata.picture = profile.picture;

    if (Object.keys(metadata).length > 0) {
      try {
        // Signed with the new key itself, so no other account's profile can be touched.
        const signed = await new NSecSigner(secret).signEvent({
          kind: 0,
          content: JSON.stringify(metadata),
          tags: withClientTag([]),
          created_at: Math.floor(Date.now() / 1000),
        });
        await nostr.event(signed, { signal: AbortSignal.timeout(5000) });
      } catch {
        toast({
          title: t('Profile setup failed'),
          description: t('Your account was created but the profile could not be saved. You can update it later.'),
          variant: 'destructive',
        });
      }
    }

    // The key is brand new: there is no follow list of the person's own to overwrite.
    const invite = profile.connect ? openInvite() : undefined;
    if (invite && invite.pubkey !== pubkey) {
      try {
        const follows = await new NSecSigner(secret).signEvent({ kind: 3, content: '', tags: [['p', invite.pubkey]], created_at: Math.floor(Date.now() / 1000) });
        await nostr.event(follows, { signal: AbortSignal.timeout(5000) });
        queryClient.setQueryData(['nostr', 'follows', pubkey], [invite.pubkey]);
      } catch { /* The hello below still connects them. */ }
      planGreeting(pubkey, invite);
    }

    // A new account can be messaged from its first minute: its inbox list goes out with it.
    // The key is brand new, so there is no list of the person's own to overwrite. If this
    // fails, the "Turn on your inbox" prompt in the chat list still offers it.
    void (async () => {
      try {
        const inbox = await new NSecSigner(secret).signEvent({
          kind: 10050,
          content: '',
          tags: DEFAULT_INBOX_RELAYS.map((url) => ['relay', url]),
          created_at: Math.floor(Date.now() / 1000),
        });
        await nostr.event(inbox, { relays: [...new Set([...DEFAULT_INBOX_RELAYS, ...DISCOVERY_RELAYS])], signal: AbortSignal.timeout(10_000) });
        void queryClient.invalidateQueries({ queryKey: ['nostr', 'dm-relays', pubkey] });
      } catch { /* The prompt in the chat list covers it. */ }
    })();

    void countInvite(new NSecSigner(secret));
    login.nsec(nsec);
    markKeySaved(pubkey);
    toast({ title: name ? t('Welcome, {name}! 🐝').replace('{name}', () => name) : t('Welcome to nostr.buzz! 🐝') });
    onDone();
  };

  const actions: { how: Kept; label: string; icon: typeof Copy; run(): void }[] = [
    { how: 'copied', label: t('Copy'), icon: Copy, run: () => void copy() },
    { how: 'downloaded', label: t('Download'), icon: Download, run: download },
    ...(Credential ? [{ how: 'stored' as const, label: t('Passwords'), icon: KeyRound, run: () => void store() }] : []),
  ];

  return (
    <form onSubmit={(event) => void finish(event)} className="flex min-h-0 flex-1 flex-col gap-4">
      {/* Lets the browser offer to keep the key in its password manager when the form is sent. */}
      <input type="text" name="username" autoComplete="username" defaultValue={npub} tabIndex={-1} aria-hidden="true" className="sr-only" />
      <input type="password" name="password" autoComplete="new-password" defaultValue={nsec} tabIndex={-1} aria-hidden="true" className="sr-only" />

      <DialogBody className="space-y-4 pt-2">
        <p className="text-center text-muted-foreground">
          {t('Your key is your account. Nobody can reset it, so keep a copy.')}
        </p>

        <div className="relative overflow-hidden rounded-2xl border bg-muted/60">
          <p
            dir="ltr"
            translate="no"
            aria-hidden={!revealed}
            className={cn('py-3.5 pr-11 pl-4 font-mono text-sm leading-relaxed break-all select-all motion-safe:transition-[filter] rtl:pr-4 rtl:pl-11', !revealed && 'blur-sm select-none')}
          >
            {nsec}
          </p>
          {revealed ? (
            <button
              type="button"
              onClick={() => setRevealed(false)}
              aria-label={t('Hide key')}
              className="absolute end-1.5 top-1.5 grid size-8 place-items-center rounded-full bg-background/80 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <EyeOff className="size-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setRevealed(true)}
              className="absolute inset-0 flex items-center justify-center gap-2 bg-background/40 text-sm font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <Eye aria-hidden="true" className="size-4" /> {t('Tap to show')}
            </button>
          )}
        </div>

        <div className={cn('grid gap-2', actions.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
          {actions.map(({ how, label, icon: Icon, run }) => {
            const done = kept.includes(how);
            return (
              <Button key={how} type="button" variant="outline" onClick={run} className={cn('h-16 min-w-0 flex-col gap-1 rounded-xl px-1.5 text-sm', done && 'border-primary/60 text-amber-700 dark:text-amber-300')}>
                {done ? <Check className="size-5" /> : <Icon className="size-5" />}
                <span className="max-w-full truncate">{label}</span>
              </Button>
            );
          })}
        </div>

        <p className="flex gap-2 rounded-xl border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-100">
          <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t('Never share it. Anyone with it can use your account.')}
        </p>

        <label className="flex cursor-pointer items-center gap-3 rounded-xl border p-3.5 motion-safe:transition-colors has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5">
          <Switch checked={confirmed} onCheckedChange={setConfirmed} />
          <span className="text-sm font-medium">{t('I saved my key somewhere safe')}</span>
        </label>
      </DialogBody>

      <DialogFooter>
        <Button type="submit" disabled={!confirmed || busy} className="h-12 w-full rounded-full text-base">
          {busy && <Loader2 className="animate-spin" />}
          {busy ? t('Creating your account…') : t('Create account')}
        </Button>
      </DialogFooter>
    </form>
  );
}
