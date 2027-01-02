import { Loader2, Sparkles } from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';

import { BlobImage } from '@/components/media/BlobMedia';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useAi } from '@/hooks/useAi';
import { useToast } from '@/hooks/useToast';
import { cleanDraft, PICTURE_PROMPT } from '@/lib/ai/assistant';
import { aiSeesPictures, askAi } from '@/lib/ai/model';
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

  const { offered } = useAi();
  const { toast } = useToast();
  const [sees, setSees] = useState(false);
  const [looking, setLooking] = useState(false);
  const running = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    let current = true;
    if (offered && preview) void aiSeesPictures().then((can) => { if (current) setSees(can); });
    return () => { current = false; running.current?.abort(); };
  }, [offered, preview]);
  const describe = async () => {
    if (!preview || looking) return;
    const controller = new AbortController();
    running.current = controller;
    setLooking(true);
    try {
      const response = await fetch(preview, { signal: controller.signal });
      if (!response.ok) throw new Error('No photo');
      const answer = cleanDraft(await askAi({ system: PICTURE_PROMPT(), prompt: 'Describe this photo.', image: await response.blob(), signal: controller.signal }));
      if (answer) setText(answer.slice(0, MAX_ALT_TEXT));
    } catch {
      if (!controller.signal.aborted) toast({ title: t('No answer. Try again.'), variant: 'destructive' });
    } finally {
      setLooking(false);
    }
  };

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
            {sees && (
              <Button type="button" variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" disabled={looking} onClick={() => void describe()}>
                {looking ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Sparkles aria-hidden="true" />} {t('Describe for me')}
              </Button>
            )}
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
