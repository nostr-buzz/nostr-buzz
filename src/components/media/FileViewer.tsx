import { X } from 'lucide-react';
import { Suspense, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { t } from '@/lib/i18n';
import { downloadFile, modelFormat, type ViewableType } from '@/lib/media/verifiedFile';
import { lazy } from '@/lib/lazy';

const PdfView = lazy(() => import('@/components/media/viewer/PdfView').then((module) => ({ default: module.PdfView })));
const EpubView = lazy(() => import('@/components/media/viewer/EpubView').then((module) => ({ default: module.EpubView })));
const ModelView = lazy(() => import('@/components/media/viewer/ModelView').then((module) => ({ default: module.ModelView })));

export interface ViewFile { url: string; type: ViewableType; name: string; mime?: string; hash?: string }

/** Opens a PDF, a book or a 3D model inside the app. */
export default function FileViewer({ file, onClose }: { file: ViewFile; onClose: () => void }) {
  const [blob, setBlob] = useState<Blob>();
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string>();
  const { url, hash } = file;
  useEffect(() => {
    const stop = new AbortController();
    downloadFile(url, hash, stop.signal, (share) => { if (!stop.signal.aborted) setProgress(share); }).then((done) => { if (!stop.signal.aborted) setBlob(done); }, (reason: unknown) => {
      if (!stop.signal.aborted) setError(reason instanceof Error ? reason.message : t('Could not load it.'));
    });
    return () => stop.abort();
  }, [url, hash]);
  const key = hash ?? url;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent flush showCloseButton={false} onOpenAutoFocus={(event) => event.preventDefault()} className="flex h-[100dvh] max-h-[100dvh] flex-col gap-0 overflow-hidden sm:h-[92dvh] sm:max-w-4xl">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-2 sm:px-3">
          <Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Close')} onClick={onClose}><X className="size-5" /></Button>
          <DialogTitle dir="auto" className="min-w-0 flex-1 truncate font-display text-lg font-bold">{file.name}</DialogTitle>
          <DialogDescription className="sr-only">{t('File')}</DialogDescription>
        </header>
        {error ? <p role="alert" className="p-8 text-center text-muted-foreground">{error}</p>
          : !blob ? <div className="grid flex-1 place-items-center p-8"><Progress value={progress * 100} aria-label={t('Downloading…')} className="max-w-xs" /></div>
          : (
            <Suspense fallback={<div className="flex-1" />}>
              {file.type === 'pdf' ? <PdfView file={blob} name={key} /> : file.type === 'epub' ? <EpubView file={blob} name={key} /> : <ModelView file={blob} format={modelFormat(file.name, file.mime) ?? modelFormat(url) ?? 'glb'} name={file.name} />}
            </Suspense>
          )}
      </DialogContent>
    </Dialog>
  );
}
