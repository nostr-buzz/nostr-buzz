import { type FormEvent, useId, useState } from 'react';

import { BlobImage } from '@/components/media/BlobMedia';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { locale, t } from '@/lib/i18n';
import { MAX_ALT_TEXT } from '@/lib/media/altText';

/** Describe a photo for people who can't see it. */
export function AltTextDialog({ value, preview, onSave, onClose }: {
  value: string;
  /** The uploaded photo, shown while writing. */
  preview?: string;
  onSave: (alt: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(value);
  const fieldId = useId();
  const left = MAX_ALT_TEXT - text.length;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave(text);
    onClose();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t('Describe this photo')}</DialogTitle>
            <DialogDescription>{t('For people who use screen readers.')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {preview && (
              <div className="grid place-items-center overflow-hidden rounded-xl bg-muted/50">
                <BlobImage src={preview} lazy={false} className="max-h-48" imgClassName="max-h-48 w-auto object-contain" />
              </div>
            )}
            <label htmlFor={fieldId} className="sr-only">{t('Description')}</label>
            <Textarea id={fieldId} value={text} onChange={event => setText(event.target.value.slice(0, MAX_ALT_TEXT))} dir="auto" rows={4}
              placeholder={t('What is in the photo?')} />
            {left < 200 && (
              <p className="text-end text-sm text-muted-foreground tabular-nums">{new Intl.NumberFormat(locale()).format(left)}</p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit">{t('Save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
