import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, Loader2, X } from 'lucide-react';
import { verifyEvent } from 'nostr-tools';
import { type ChangeEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { UserAvatar } from '@/components/chat/UserAvatar';
import { ImageCropDialog } from '@/components/profile/ImageCropDialog';
import { Nip05Claim } from '@/components/profile/Nip05Claim';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { nowSeconds } from '@/lib/dm/nip17';
import { uniqueRelays } from '@/lib/dm/relays';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

const FIELDS = ['display_name', 'name', 'about', 'picture', 'banner', 'website', 'nip05', 'lud16'] as const;
type Field = (typeof FIELDS)[number];
type Form = Record<Field, string>;
type ImageField = 'picture' | 'banner';

const ADDRESS = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}$/i;
const IMAGE_SPECS: Record<ImageField, { title: string; aspect: number; shape: 'circle' | 'rect'; output: { width: number; height: number } }> = {
  picture: { title: 'Profile photo', aspect: 1, shape: 'circle', output: { width: 512, height: 512 } },
  banner: { title: 'Banner', aspect: 3, shape: 'rect', output: { width: 1500, height: 500 } },
};

/** "example.com" → "https://example.com"; undefined when it can't be a public https link. */
function normalizeWebsite(value: string): string | undefined {
  const text = value.trim();
  if (!text) return '';
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  return sanitizeUrl(withScheme) && new URL(withScheme).hostname.includes('.') ? withScheme : undefined;
}

export function EditProfileDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [dirty, setDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const request = (next: boolean) => {
    if (!next && dirty) {
      setConfirmDiscard(true);
      return;
    }
    if (!next) setDirty(false);
    onOpenChange(next);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={request}>
        <DialogContent
          showCloseButton={false}
          // Don't put a focus ring on the close button the moment it opens.
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="flex max-h-[100dvh] flex-col gap-0 overflow-hidden p-0 sm:max-h-[90dvh] sm:max-w-xl"
        >
          {open && (
            <ProfileForm
              onClose={() => request(false)}
              onSaved={() => {
                setDirty(false);
                onOpenChange(false);
              }}
              onDirtyChange={setDirty}
            />
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard changes?</AlertDialogTitle>
            <AlertDialogDescription>Your edits haven't been saved.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                setDirty(false);
                onOpenChange(false);
              }}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ProfileForm({ onClose, onSaved, onDirtyChange }: { onClose: () => void; onSaved: () => void; onDirtyChange: (dirty: boolean) => void }) {
  const { user, metadata } = useCurrentUser();
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const discovery = useDiscoveryRelays();
  const upload = useUploadFile();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const pictureInput = useRef<HTMLInputElement>(null);
  const bannerInput = useRef<HTMLInputElement>(null);

  const [initial] = useState<Form>(() => {
    const values = {} as Form;
    for (const field of FIELDS) {
      const value = metadata?.[field];
      values[field] = typeof value === 'string' ? value : '';
    }
    return values;
  });
  const [form, setForm] = useState<Form>(initial);
  const [uploading, setUploading] = useState<Record<ImageField, boolean>>({ picture: false, banner: false });
  // Shown at once while the upload runs.
  const [previews, setPreviews] = useState<Partial<Record<ImageField, string>>>({});
  const [crop, setCrop] = useState<{ field: ImageField; file: File } | null>(null);
  const [saving, setSaving] = useState(false);
  const objectUrls = useRef<string[]>([]);

  useEffect(() => () => objectUrls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const dirty = FIELDS.some((field) => form[field].trim() !== initial[field].trim());
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  if (!user) return null;

  const website = normalizeWebsite(form.website);
  const errors: Partial<Record<Field, string>> = {
    website: website === undefined ? 'Enter a link like yoursite.com' : undefined,
    lud16: form.lud16.trim() && !ADDRESS.test(form.lud16.trim()) ? 'Use the form you@wallet.com' : undefined,
    nip05: form.nip05.trim() && !ADDRESS.test(form.nip05.trim()) ? 'Use the form you@yourdomain.com' : undefined,
  };
  const hasErrors = Object.values(errors).some(Boolean);
  const busy = saving || uploading.picture || uploading.banner;

  const set = (field: Field) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  const uploadImage = async (field: ImageField, file: File) => {
    const local = URL.createObjectURL(file);
    objectUrls.current.push(local);
    setPreviews((current) => ({ ...current, [field]: local }));
    setUploading((current) => ({ ...current, [field]: true }));
    try {
      const tags = await upload.mutateAsync(file);
      const url = tags.find(([name]) => name === 'url')?.[1];
      if (!url) throw new Error('The server did not return a link.');
      setForm((current) => ({ ...current, [field]: url }));
    } catch (error) {
      setPreviews((current) => ({ ...current, [field]: undefined }));
      toast({ title: 'Upload failed', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setUploading((current) => ({ ...current, [field]: false }));
    }
  };

  const onPick = (field: ImageField, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast({ title: 'Choose an image', variant: 'destructive' });
      return;
    }
    // Animated GIFs would lose their animation in the cropper: use them as they are.
    if (file.type === 'image/gif') void uploadImage(field, file);
    else setCrop({ field, file });
  };

  const save = async () => {
    if (!dirty || hasErrors || busy) return;
    setSaving(true);
    try {
      const relays = uniqueRelays([...config.relayMetadata.relays.filter((relay) => relay.write).map((relay) => relay.url), ...discovery]);
      // Start from the newest profile, so fields other apps added are kept.
      const events = await nostr.query([{ kinds: [0], authors: [user.pubkey], limit: 1 }], { signal: AbortSignal.timeout(6000), relays });
      const cached = queryClient.getQueryData<{ event?: NostrEvent }>(['nostr', 'author', user.pubkey])?.event;
      const latest = [...events, ...(cached ? [cached] : [])]
        .filter((event) => event.kind === 0 && event.pubkey === user.pubkey && verifyEvent(event))
        .sort((a, b) => b.created_at - a.created_at)[0];

      let base: Record<string, unknown> = {};
      try {
        const parsed: unknown = latest ? JSON.parse(latest.content) : {};
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) base = parsed as Record<string, unknown>;
      } catch {
        base = {};
      }
      const next: Record<string, unknown> = { ...base };
      for (const field of FIELDS) {
        const value = field === 'website' ? (website ?? '') : form[field].trim();
        if (value) next[field] = value;
        else delete next[field];
      }

      const event = await user.signer.signEvent({
        kind: 0,
        content: JSON.stringify(next),
        tags: latest?.tags ?? [],
        created_at: Math.max(nowSeconds(), (latest?.created_at ?? 0) + 1),
      });
      await nostr.event(event, { relays, signal: AbortSignal.timeout(10_000) });
      queryClient.setQueryData(['nostr', 'author', user.pubkey], { event, metadata: next });
      await queryClient.invalidateQueries({ queryKey: ['nostr', 'logins'] });
      toast({ title: 'Profile saved' });
      onSaved();
    } catch (error) {
      toast({ title: 'Could not save profile', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const banner = previews.banner ?? sanitizeUrl(form.banner);
  const picture = previews.picture ?? sanitizeUrl(form.picture);
  const spec = crop ? IMAGE_SPECS[crop.field] : undefined;

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-2 sm:px-3">
        <Button variant="ghost" size="icon" className="rounded-full" aria-label="Close" onClick={onClose}>
          <X className="size-5" />
        </Button>
        <DialogTitle className="flex-1 font-display text-lg font-bold">Edit profile</DialogTitle>
        <DialogDescription className="sr-only">Your photo, banner, name and links. Your profile is public.</DialogDescription>
        <Button className="rounded-full px-5 font-bold" disabled={!dirty || hasErrors || busy} onClick={() => void save()}>
          {saving && <Loader2 className="animate-spin" />} Save
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Banner: the whole area is the button. */}
        <div className="relative aspect-[3/1] bg-gradient-to-br from-amber-200 via-amber-400 to-amber-600">
          {banner && <img src={banner} alt="" className="size-full object-cover" />}
          <div className="absolute inset-0 flex items-center justify-center gap-3 bg-black/30">
            <OverlayButton label="Change banner" onClick={() => bannerInput.current?.click()} busy={uploading.banner}>
              <Camera className="size-5" />
            </OverlayButton>
            {banner && !uploading.banner && (
              <OverlayButton
                label="Remove banner"
                onClick={() => {
                  setPreviews((current) => ({ ...current, banner: undefined }));
                  setForm((current) => ({ ...current, banner: '' }));
                }}
              >
                <X className="size-5" />
              </OverlayButton>
            )}
          </div>
        </div>

        <div className="px-4 sm:px-5">
          <div className="relative -mt-12 size-24 rounded-full ring-4 ring-background sm:-mt-14 sm:size-28">
            {picture ? (
              <img src={picture} alt="" className="size-full rounded-full object-cover" />
            ) : (
              <UserAvatar pubkey={user.pubkey} className="size-full text-3xl" />
            )}
            <button
              type="button"
              aria-label="Change profile photo"
              onClick={() => pictureInput.current?.click()}
              className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 text-white transition-colors hover:bg-black/55 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {uploading.picture ? <Loader2 className="size-6 animate-spin" /> : <Camera className="size-6" />}
            </button>
          </div>

          <div className="space-y-4 py-5">
            <TextField label="Name" value={form.display_name} onChange={set('display_name')} max={50} />
            <TextField label="Username" value={form.name} onChange={set('name')} max={50} hint="A short name, shown when there is no display name." />
            <TextField label="Bio" value={form.about} onChange={set('about')} max={600} multiline />
            <TextField label="Website" value={form.website} onChange={set('website')} placeholder="yoursite.com" inputMode="url" error={errors.website} dir="ltr" />
            <TextField
              label="Lightning address"
              value={form.lud16}
              onChange={set('lud16')}
              placeholder="you@walletofsatoshi.com"
              inputMode="email"
              hint="Lets people zap you."
              error={errors.lud16}
              dir="ltr"
            />
            <TextField
              label="Nostr address (NIP-05)"
              value={form.nip05}
              onChange={set('nip05')}
              placeholder="you@yourdomain.com"
              inputMode="email"
              hint="A verified name from a domain you trust."
              error={errors.nip05}
              dir="ltr"
            />
            <Nip05Claim value={form.nip05} onUse={(nip05) => setForm((current) => ({ ...current, nip05 }))} />
          </div>
        </div>
      </div>

      <input ref={pictureInput} type="file" accept="image/*" className="hidden" tabIndex={-1} onChange={(event) => onPick('picture', event)} />
      <input ref={bannerInput} type="file" accept="image/*" className="hidden" tabIndex={-1} onChange={(event) => onPick('banner', event)} />

      <ImageCropDialog
        file={crop?.file ?? null}
        title={spec?.title ?? ''}
        aspect={spec?.aspect ?? 1}
        shape={spec?.shape ?? 'circle'}
        output={spec?.output ?? { width: 512, height: 512 }}
        onCancel={() => setCrop(null)}
        onCropped={(file) => {
          const field = crop?.field;
          setCrop(null);
          if (field) void uploadImage(field, file);
        }}
      />
    </>
  );
}

function OverlayButton({ label, onClick, busy, children }: { label: string; onClick: () => void; busy?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={busy}
      className="flex size-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-colors hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none disabled:cursor-wait"
    >
      {busy ? <Loader2 className="size-5 animate-spin" /> : children}
    </button>
  );
}

/** A field with its label inside the box and a character count, like X's profile editor. */
function TextField({
  label,
  value,
  onChange,
  max,
  multiline,
  placeholder,
  hint,
  error,
  inputMode,
  dir = 'auto',
}: {
  label: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  max?: number;
  multiline?: boolean;
  placeholder?: string;
  hint?: string;
  error?: string;
  inputMode?: 'url' | 'email';
  dir?: 'auto' | 'ltr';
}) {
  const id = useId();
  const described = hint || error ? `${id}-note` : undefined;
  const control = cn('mt-0.5 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground/60');
  return (
    <div>
      <div
        className={cn(
          'rounded-xl border bg-background px-3 pt-2 pb-2 transition-[border-color,box-shadow] focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/25',
          error && 'border-destructive focus-within:border-destructive focus-within:ring-destructive/20',
        )}
      >
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <label htmlFor={id}>{label}</label>
          {max !== undefined && (
            <span className="tabular-nums" aria-hidden="true">
              {value.length}/{max}
            </span>
          )}
        </div>
        {multiline ? (
          <textarea
            id={id}
            value={value}
            onChange={onChange}
            maxLength={max}
            rows={3}
            dir={dir}
            placeholder={placeholder}
            aria-invalid={!!error}
            aria-describedby={described}
            className={cn(control, 'field-sizing-content min-h-20 resize-none leading-6')}
          />
        ) : (
          <input
            id={id}
            value={value}
            onChange={onChange}
            maxLength={max}
            dir={dir}
            placeholder={placeholder}
            inputMode={inputMode}
            autoCapitalize={inputMode ? 'off' : undefined}
            autoCorrect={inputMode ? 'off' : undefined}
            spellCheck={inputMode ? false : undefined}
            aria-invalid={!!error}
            aria-describedby={described}
            className={control}
          />
        )}
      </div>
      {(error || hint) && (
        <p id={described} className={cn('mt-1 px-1 text-xs', error ? 'text-destructive' : 'text-muted-foreground')}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
