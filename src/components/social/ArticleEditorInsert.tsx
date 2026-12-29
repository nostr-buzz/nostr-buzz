import { Loader2, Upload } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { LocalMediaPreview } from '@/components/media/LocalMediaPreview';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUploadFile } from '@/hooks/useUploadFile';
import { isPhoto } from '@/lib/media/heic';
import { sanitizeUrl } from '@/lib/sanitize';

import { t } from '@/lib/i18n';
export interface InsertTarget {
  revision: number;
  start: number;
  end: number;
}

interface Props {
  kind: 'link' | 'image';
  initialLabel: string;
  disabled: boolean;
  capture: () => InsertTarget | undefined;
  /** Put the link or picture at that place. False when the text changed meanwhile. */
  onInsert: (target: InsertTarget, label: string, url: string) => boolean;
  onCancel: () => void;
  onUploadPendingChange?: (pending: boolean) => void;
}

export function ArticleEditorInsert({ kind, initialLabel, disabled, capture, onInsert, onCancel, onUploadPendingChange }: Props) {
  const image = kind === 'image';
  const picker = useRef<HTMLInputElement>(null);
  const urlField = useRef<HTMLInputElement>(null);
  const upload = useUploadFile();
  const [label, setLabel] = useState(initialLabel);
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File>();
  const [error, setError] = useState('');
  const pending = useRef<InsertTarget | null>(null);
  const latest = useRef({ onInsert, onUploadPendingChange });
  useLayoutEffect(() => { latest.current = { onInsert, onUploadPendingChange }; });
  useLayoutEffect(() => {
    urlField.current?.focus();
    return () => {
      if (pending.current) {
        pending.current = null;
        latest.current.onUploadPendingChange?.(false);
      }
    };
  }, []);

  const uploaded = sanitizeUrl(upload.data?.find(([name]) => name === 'url')?.[1]);
  const uploading = upload.isPending;
  const safeUrl = uploaded ?? sanitizeUrl(url);
  const invalidUrl = !!url.trim() && !safeUrl;
  const message = error || upload.error?.message || (upload.isSuccess && (uploaded
    ? t('Upload complete. The article changed. Place your cursor and insert it again.')
    : t('The upload server returned an invalid URL. Try another file or enter an HTTPS URL.')));

  // Apply the result after React commits the draft and its current callbacks.
  // A keyed draft switch unmounts this picker before it can apply a late result.
  useEffect(() => {
    const target = pending.current;
    if (!target || (!upload.isSuccess && !upload.isError)) return;
    pending.current = null;
    if (uploaded) latest.current.onInsert(target, label, uploaded);
    latest.current.onUploadPendingChange?.(false);
  }, [upload.isSuccess, upload.isError, uploaded, kind, label]);

  function insert() {
    const target = capture();
    if (!target || disabled || pending.current) return;
    if (!file || uploaded) {
      if (safeUrl) onInsert(target, label, safeUrl);
      return;
    }
    pending.current = target;
    setError('');
    latest.current.onUploadPendingChange?.(true);
    upload.mutate(file);
  }

  return (
    <section aria-label={image ? t('Insert image') : t('Insert link')} aria-busy={uploading}
      className="space-y-3 border-b bg-muted/25 px-4 py-4"
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        }
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.type !== 'file') {
          event.preventDefault();
          insert();
        }
      }}>
      <div className="space-y-2">
        <Label htmlFor="article-resource-url">{image ? t('Image URL') : t('Link URL')}</Label>
        <div className="flex flex-wrap gap-2">
          <Input ref={urlField} id="article-resource-url" type="url" dir="ltr" placeholder="https://"
            className="min-w-36 flex-1 bg-background focus-visible:ring-2 focus-visible:ring-ring"
            value={uploaded ?? url} disabled={disabled || uploading} aria-invalid={invalidUrl}
            aria-describedby={invalidUrl ? 'article-resource-url-error' : undefined}
            onChange={event => { upload.reset(); setUrl(event.target.value); setFile(undefined); setError(''); }} />
          <Button type="button" variant="outline" disabled={disabled || uploading} onClick={() => picker.current?.click()}>
            <Upload aria-hidden="true" />{image ? t('Choose image') : t('Choose file')}
          </Button>
          <input ref={picker} type="file" hidden accept={image ? 'image/*,.heic,.heif' : undefined} aria-label={image ? t('Choose image to upload') : t('Choose file to upload')}
            disabled={disabled || uploading} onChange={event => {
              const chosen = event.target.files?.[0];
              event.target.value = '';
              if (!chosen) return;
              upload.reset();
              if (image && !isPhoto(chosen)) {
                setError(t('Choose an image file.'));
                return;
              }
              setFile(chosen);
              setUrl('');
              setError('');
              if (!image && !label.trim()) setLabel(chosen.name);
            }} />
        </div>
        {image && file && <div className="overflow-hidden rounded-lg bg-muted/50"><LocalMediaPreview file={file} uploadedUrl={uploaded} /></div>}
        {file && <p dir="auto" className="text-sm wrap-anywhere text-muted-foreground">{file.name}</p>}
        {invalidUrl && <p id="article-resource-url-error" className="text-sm text-destructive">{t('Enter a valid HTTPS URL.')}</p>}
      </div>
      <div className="space-y-2">
        <Label htmlFor="article-resource-label">{image ? t('Alt text') : t('Link text')}</Label>
        <Input id="article-resource-label" dir="auto" value={label} disabled={disabled || uploading}
          placeholder={image ? t('Describe the image for readers') : t('Text shown in the article')}
          className="bg-background focus-visible:ring-2 focus-visible:ring-ring" onChange={event => setLabel(event.target.value)} />
      </div>
      {message && <p role="alert" className="text-sm wrap-anywhere">{message}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>{t('Cancel')}</Button>
        <Button type="button" disabled={disabled || uploading || (!file && !safeUrl)} onClick={insert}>
          {uploading && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
          {uploading ? t('Uploading…') : file && !uploaded ? t('Upload and insert') : image ? t('Insert image') : t('Insert link')}
        </Button>
      </div>
    </section>
  );
}
