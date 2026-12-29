import { Camera, Loader2, Plus, Shapes, X } from 'lucide-react';
import { type ChangeEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { ScrollArea } from '@/components/ui/scroll-area';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { ImageCropDialog } from '@/components/profile/ImageCropDialog';
import { Nip05Claim } from '@/components/profile/Nip05Claim';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { readShape, shapeStyle } from '@/lib/avatarShape';
import { openPhoto } from '@/lib/media/compress';
import { MAX_FIELDS, profileExtras, readBirthday } from '@/lib/profileExtras';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useCustomEmoji } from '@/hooks/useCustomEmoji';
import { useToast } from '@/hooks/useToast';
import { useUpdateProfile } from '@/hooks/useUpdateProfile';
import { useUploadFile } from '@/hooks/useUploadFile';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
const FIELDS = ['display_name', 'name', 'about', 'picture', 'banner', 'website', 'nip05', 'lud16'] as const;
type Field = (typeof FIELDS)[number];
type Form = Record<Field, string>;
type ImageField = 'picture' | 'banner';

const ADDRESS = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}$/i;
const IMAGE_SPECS: Record<ImageField, { title: string; aspect: number; shape: 'circle' | 'rect'; output: { width: number; height: number } }> = {
  picture: { title: t('Profile photo'), aspect: 1, shape: 'circle', output: { width: 512, height: 512 } },
  banner: { title: t('Banner'), aspect: 3, shape: 'rect', output: { width: 1500, height: 500 } },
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
          flush
          showCloseButton={false}
          // Don't put a focus ring on the close button the moment it opens.
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="flex max-h-[100dvh] flex-col gap-0 overflow-hidden sm:max-h-[90dvh] sm:max-w-xl"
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
            <AlertDialogTitle>{t('Discard changes?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>{t('Your edits haven\'t been saved.')}</AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Keep editing')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                setDirty(false);
                onOpenChange(false);
              }}
            >
              {t('Discard')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ProfileForm({ onClose, onSaved, onDirtyChange }: { onClose: () => void; onSaved: () => void; onDirtyChange: (dirty: boolean) => void }) {
  const { user, metadata } = useCurrentUser();
  const author = useAuthor(user?.pubkey);
  const upload = useUploadFile();
  const updateProfile = useUpdateProfile();
  const emojiPack = useCustomEmoji();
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
  const [initialExtras] = useState(() => {
    const { bot, birthday } = profileExtras(author.data?.event);
    return { bot, year: String(birthday?.year ?? ''), month: String(birthday?.month ?? ''), day: String(birthday?.day ?? '') };
  });
  const [extras, setExtras] = useState(initialExtras);
  const [initialShape] = useState(() => readShape((metadata as { shape?: unknown } | undefined)?.shape) ?? '');
  const [shape, setShape] = useState(initialShape);
  const [initialLines] = useState(() => profileExtras(author.data?.event).fields.map((line, id) => ({ ...line, id })));
  const [lines, setLines] = useState(initialLines);
  const nextLine = useRef(initialLines.length);
  const written = lines.map(({ label, value }) => [label.trim(), value.trim()]);
  const linesChanged = JSON.stringify(written) !== JSON.stringify(initialLines.map(({ label, value }) => [label, value]));
  // A line needs both parts; one with neither is left out.
  const badLines = written.some(([label, value]) => !label !== !value);
  const [uploading, setUploading] = useState<Record<ImageField, boolean>>({ picture: false, banner: false });
  // Shown at once while the upload runs.
  const [previews, setPreviews] = useState<Partial<Record<ImageField, string>>>({});
  const [crop, setCrop] = useState<{ field: ImageField; file: File } | null>(null);
  const [saving, setSaving] = useState(false);
  const objectUrls = useRef<string[]>([]);

  useEffect(() => () => objectUrls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const born = extras.year || extras.month || extras.day;
  const birthday = readBirthday({ year: Number(extras.year) || undefined, month: Number(extras.month) || undefined, day: Number(extras.day) || undefined });
  // Every part written must be part of a real date.
  const badBirthday = !!born && (['year', 'month', 'day'] as const).some((part) => !!extras[part] && birthday?.[part] !== Number(extras[part]));
  const dirty = FIELDS.some((field) => form[field].trim() !== initial[field].trim())
    || (['bot', 'year', 'month', 'day'] as const).some((part) => extras[part] !== initialExtras[part]) || linesChanged || shape !== initialShape;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  if (!user) return null;

  const website = normalizeWebsite(form.website);
  const errors: Partial<Record<Field, string>> = {
    website: website === undefined ? t('Enter a link like yoursite.com') : undefined,
    lud16: form.lud16.trim() && !ADDRESS.test(form.lud16.trim()) ? t('Use the form you@wallet.com') : undefined,
    nip05: form.nip05.trim() && !ADDRESS.test(form.nip05.trim()) ? t('Use the form you@yourdomain.com') : undefined,
  };
  const hasErrors = badBirthday || badLines || Object.values(errors).some(Boolean);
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
      if (!url) throw new Error(t('The server did not return a link.'));
      setForm((current) => ({ ...current, [field]: url }));
    } catch (error) {
      setPreviews((current) => ({ ...current, [field]: undefined }));
      toast({ title: t('Upload failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setUploading((current) => ({ ...current, [field]: false }));
    }
  };

  const onPick = async (field: ImageField, event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen) return;
    const file = await openPhoto(chosen);
    if (!file.type.startsWith('image/')) {
      toast({ title: t('Choose an image'), variant: 'destructive' });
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
      await updateProfile({
        ...Object.fromEntries(FIELDS.map((field) => [field, field === 'website' ? (website ?? '') : form[field].trim()])),
        // Left alone unless changed here: another app may keep more in them.
        ...(extras.bot !== initialExtras.bot && { bot: extras.bot }),
        ...((['year', 'month', 'day'] as const).some((part) => extras[part] !== initialExtras[part]) && { birthday }),
        ...(shape !== initialShape && { shape }),
        ...(linesChanged && { fields: written.filter(([label]) => label) }),
      }, emojiPack);
      toast({ title: t('Profile saved') });
      onSaved();
    } catch (error) {
      toast({ title: t('Could not save profile'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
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
        <Button variant="ghost" size="icon" className="rounded-full" aria-label={t('Close')} onClick={onClose}>
          <X className="size-5" />
        </Button>
        <DialogTitle className="flex-1 font-display text-lg font-bold">{t('Edit profile')}</DialogTitle>
        <DialogDescription className="sr-only">{t('Your photo, banner, name and links. Your profile is public.')}</DialogDescription>
        <Button className="rounded-full px-5 font-bold" disabled={!dirty || hasErrors || busy} onClick={() => void save()}>
          {saving && <Loader2 className="animate-spin" />} {t('Save')}
        </Button>
      </header>

      <ScrollArea className="flex-1">
        {/* Banner: the whole area is the button. */}
        <div className="relative aspect-[3/1] bg-amber-400">
          {banner && <BlobImage key={banner} src={banner} lazy={false} className="size-full" fallback={<span />} />}
          <div className="absolute inset-0 flex items-center justify-center gap-3 bg-black/30">
            <OverlayButton label={t('Change banner')} onClick={() => bannerInput.current?.click()} busy={uploading.banner}>
              <Camera className="size-5" />
            </OverlayButton>
            {banner && !uploading.banner && (
              <OverlayButton
                label={t('Remove banner')}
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
          <div className="relative -mt-12 size-24 rounded-full ring-4 ring-background sm:-mt-14 sm:size-28" style={shapeStyle(shape)}>
            {picture ? (
              <BlobImage
                key={picture}
                src={picture}
                variant="avatar"
                lazy={false}
                className="size-full rounded-full"
                imgClassName="size-full rounded-full object-cover"
                fallback={<UserAvatar pubkey={user.pubkey} className="size-full text-3xl" />}
              />
            ) : (
              <UserAvatar pubkey={user.pubkey} className="size-full text-3xl" />
            )}
            <button
              type="button"
              aria-label={t('Change profile photo')}
              onClick={() => pictureInput.current?.click()}
              className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 text-white transition-colors hover:bg-black/55 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {uploading.picture ? <Loader2 className="size-6 animate-spin" /> : <Camera className="size-6" />}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <EmojiPicker sheetOnMobile onSelect={(emoji, custom) => {
              if (!custom && shapeStyle(emoji)) setShape(emoji);
              else toast({ title: t('This emoji makes no shape') });
            }}>
              <Button type="button" variant="outline" size="sm" className="rounded-full pointer-coarse:h-11"><Shapes /> {t('Photo shape')} {shape && <span className="text-base leading-none">{shape}</span>}</Button>
            </EmojiPicker>
            {shape && <Button type="button" variant="ghost" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => setShape('')}>{t('Circle')}</Button>}
          </div>

          <div className="space-y-4 py-5">
            <TextField label={t('Name')} value={form.display_name} onChange={set('display_name')} max={50} />
            <TextField label={t('Username')} value={form.name} onChange={set('name')} max={50} hint={t('A short name, shown when there is no display name.')} />
            <TextField label={t('Bio')} value={form.about} onChange={set('about')} max={600} multiline />
            <TextField label={t('Website')} value={form.website} onChange={set('website')} placeholder="yoursite.com" inputMode="url" error={errors.website} dir="ltr" />
            <TextField
              label={t('Lightning address')}
              value={form.lud16}
              onChange={set('lud16')}
              placeholder="you@walletofsatoshi.com"
              inputMode="email"
              hint={t('Lets people zap you.')}
              error={errors.lud16}
              dir="ltr"
            />
            <TextField
              label={t('Nostr address (NIP-05)')}
              value={form.nip05}
              onChange={set('nip05')}
              placeholder="you@yourdomain.com"
              inputMode="email"
              hint={t('A verified name from a domain you trust.')}
              error={errors.nip05}
              dir="ltr"
            />
            <Nip05Claim value={form.nip05} onUse={(nip05) => setForm((current) => ({ ...current, nip05 }))} />
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">{t('Birthday')}</legend>
              <div className="grid grid-cols-3 gap-2">
                {([['day', t('Day'), 2], ['month', t('Month'), 2], ['year', t('Year'), 4]] as const).map(([part, label, length]) => (
                  <Input key={part} inputMode="numeric" value={extras[part]} placeholder={label} aria-label={label} aria-invalid={badBirthday} maxLength={length} className="h-11 rounded-xl"
                    onChange={(event) => { const digits = event.target.value.replace(/\D/g, ''); setExtras((current) => ({ ...current, [part]: digits })); }} />
                ))}
              </div>
              <p className={cn('mt-1 text-xs', badBirthday ? 'text-destructive' : 'text-muted-foreground')}>{badBirthday ? t('This is not a date.') : t('Everyone can see it. The year is optional.')}</p>
            </fieldset>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">{t('More about you')}</legend>
              <div className="space-y-2">
                {lines.map((line) => {
                  const change = (part: 'label' | 'value') => (event: ChangeEvent<HTMLInputElement>) =>
                    setLines((current) => current.map((other) => other.id === line.id ? { ...other, [part]: event.target.value } : other));
                  const missing = !line.label.trim() !== !line.value.trim();
                  return (
                    <div key={line.id} className="flex gap-2">
                      <Input value={line.label} maxLength={60} dir="auto" placeholder={t('Label')} aria-label={t('Label')} aria-invalid={missing && !line.label.trim()} className="h-11 w-1/3 rounded-xl" onChange={change('label')} />
                      <Input value={line.value} maxLength={500} dir="auto" placeholder={t('Text or link')} aria-label={t('Text or link')} aria-invalid={missing && !line.value.trim()} className="h-11 min-w-0 flex-1 rounded-xl" onChange={change('value')} />
                      <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 rounded-full" aria-label={t('Remove')} onClick={() => setLines((current) => current.filter((other) => other.id !== line.id))}><X /></Button>
                    </div>
                  );
                })}
                {lines.length < MAX_FIELDS && (
                  <Button type="button" variant="outline" className="h-11 rounded-full" onClick={() => setLines((current) => [...current, { id: nextLine.current++, label: '', value: '' }])}><Plus /> {t('Add a line')}</Button>
                )}
              </div>
            </fieldset>
            <label className="flex min-h-11 items-center justify-between gap-4 text-sm font-medium">
              {t('This is a bot')}
              <Switch checked={extras.bot} onCheckedChange={(bot) => setExtras((current) => ({ ...current, bot }))} />
            </label>
          </div>
        </div>
      </ScrollArea>

      <input ref={pictureInput} type="file" accept="image/*,.heic,.heif" className="hidden" tabIndex={-1} onChange={(event) => void onPick('picture', event)} />
      <input ref={bannerInput} type="file" accept="image/*,.heic,.heif" className="hidden" tabIndex={-1} onChange={(event) => void onPick('banner', event)} />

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
          <ScrollArea asChild className="w-full">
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
          </ScrollArea>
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
