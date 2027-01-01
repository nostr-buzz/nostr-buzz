import { BookOpen, Download } from 'lucide-react';
import { Suspense, useState } from 'react';

import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { saveBlobUrl } from '@/lib/media/blobs';
import { downloadFile } from '@/lib/media/verifiedFile';
import type { BookFile } from '@/lib/social/books';
import { cn } from '@/lib/utils';
import { lazy } from '@/lib/lazy';

const FileViewer = lazy(() => import('@/components/media/FileViewer'));

/** Reads a book here, or saves its file. */
export function BookButton({ file, className }: { file: BookFile; className?: string }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const save = async () => {
    setSaving(true);
    try {
      const url = URL.createObjectURL(await downloadFile(file.url, file.hash));
      saveBlobUrl(url, `${file.title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 100)}.${file.type}`);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      toast({ title: t('Could not download.'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      <Button type="button" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => setOpen(true)}><BookOpen /> {t('Read')}</Button>
      <Button type="button" variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11" disabled={saving} onClick={() => void save()}><Download /> {t('Download')}</Button>
      {open && <Suspense fallback={null}><FileViewer file={{ url: file.url, type: file.type, name: file.title, hash: file.hash }} onClose={() => setOpen(false)} /></Suspense>}
    </div>
  );
}
