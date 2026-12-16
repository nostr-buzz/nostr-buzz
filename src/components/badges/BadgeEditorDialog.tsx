import { ImagePlus, Loader2 } from 'lucide-react';
import { useRef, useState } from 'react';

import { BadgeImage } from '@/components/badges/BadgeImage';
import { ImageCropDialog } from '@/components/profile/ImageCropDialog';
import { useDiscardPrompt } from '@/components/DiscardPrompt';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useBadgeActions } from '@/hooks/useBadges';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { t } from '@/lib/i18n';
import { type Badge, BADGE_LIMITS, badgeIdentifier } from '@/lib/social/badges';
import { sanitizeUrl } from '@/lib/sanitize';

const IMAGE_SIZE = 1024;
const THUMB_SIZE = 256;

/** A smaller copy of the cropped picture, for rows and profiles. */
async function thumbnail(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = THUMB_SIZE;
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, THUMB_SIZE, THUMB_SIZE);
  bitmap.close();
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.9));
  if (!blob) throw new Error(t('Could not prepare the image.'));
  return new File([blob], 'badge-thumb.webp', { type: blob.type });
}

/**
 * Make a badge, or change one. `taken` are the identifiers of the person's other badges, so a
 * new badge never replaces an old one by accident. Editing keeps the identifier: everyone who
 * holds the badge sees the new name and picture.
 */
export function BadgeEditorDialog({ badge, taken, onClose, onSaved }: {
  badge?: Badge;
  taken: readonly string[];
  onClose: () => void;
  onSaved?: (identifier: string) => void;
}) {
  const { toast } = useToast();
  const actions = useBadgeActions();
  const upload = useUploadFile();
  const picker = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(badge?.name ?? '');
  const [description, setDescription] = useState(badge?.description ?? '');
  const [picked, setPicked] = useState<File | null>(null);
  const [cropped, setCropped] = useState<{ file: File; preview: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const discard = useDiscardPrompt(
    name !== (badge?.name ?? '') || description !== (badge?.description ?? '') || !!cropped, onClose);

  const trimmed = name.trim();
  const preview = { name: trimmed, image: cropped?.preview ?? badge?.image, thumb: cropped?.preview ?? badge?.thumb };

  async function save() {
    if (!trimmed || busy) return;
    setBusy(true);
    setError('');
    try {
      let image = badge?.image;
      let thumb = badge?.thumb === badge?.image ? undefined : badge?.thumb;
      let sized = false;
      if (cropped) {
        const urlOf = (tags: string[][]) => sanitizeUrl(tags.find(([key]) => key === 'url')?.[1]);
        const [full, small] = await Promise.all([upload.mutateAsync(cropped.file), thumbnail(cropped.file).then(file => upload.mutateAsync(file))]);
        image = urlOf(full);
        thumb = urlOf(small);
        if (!image) throw new Error(t('The upload server returned an invalid image URL.'));
        sized = true;
      }
      let identifier = badge?.identifier;
      if (!identifier) {
        const base = badgeIdentifier(trimmed);
        identifier = base;
        for (let n = 2; taken.includes(identifier); n++) identifier = `${base}-${n}`;
      }
      await actions.save({
        identifier, name: trimmed, description: description.trim(), image, thumb,
        ...(sized && { imageSize: `${IMAGE_SIZE}x${IMAGE_SIZE}`, thumbSize: `${THUMB_SIZE}x${THUMB_SIZE}` }),
      });
      toast({ title: badge ? t('Badge updated') : t('Badge created') });
      onSaved?.(identifier);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog open={!picked} onOpenChange={open => !open && !busy && discard.close()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{badge ? t('Edit badge') : t('New badge')}</DialogTitle>
            <DialogDescription>{badge ? t('Everyone who holds it sees the change.') : t('Make it, then give it to people.')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="flex items-center gap-4">
              <BadgeImage badge={preview} className="size-24 rounded-3xl" />
              <div className="min-w-0 space-y-2">
                <Button type="button" variant="outline" className="rounded-full" disabled={busy} onClick={() => picker.current?.click()}>
                  <ImagePlus aria-hidden="true" /> {preview.image ? t('Change picture') : t('Add picture')}
                </Button>
                <p className="text-sm text-muted-foreground">{t('Square, at least 1024 px.')}</p>
              </div>
              <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" hidden aria-label={t('Choose badge picture')}
                onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) setPicked(file); }} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="badge-name">{t('Name')}</Label>
              <Input id="badge-name" dir="auto" autoFocus={!badge} value={name} maxLength={BADGE_LIMITS.name} disabled={busy}
                placeholder={t('Early supporter')} onChange={event => setName(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="badge-description">{t('What it is for')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Textarea id="badge-description" dir="auto" rows={3} value={description} maxLength={BADGE_LIMITS.description} disabled={busy}
                placeholder={t('Who gets it, and why.')} onChange={event => setDescription(event.target.value)} />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={discard.close}>{t('Cancel')}</Button>
            <Button disabled={!trimmed || busy} onClick={() => void save()}>
              {busy && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
              {badge ? t('Save') : t('Create badge')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ImageCropDialog
        file={picked}
        title={t('Badge picture')}
        aspect={1}
        shape="rect"
        output={{ width: IMAGE_SIZE, height: IMAGE_SIZE }}
        onCancel={() => setPicked(null)}
        onCropped={file => {
          if (cropped) URL.revokeObjectURL(cropped.preview);
          setCropped({ file, preview: URL.createObjectURL(file) });
          setPicked(null);
        }}
      />
      {discard.prompt}
    </>
  );
}
