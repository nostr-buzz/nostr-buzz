import { ZoomIn, ZoomOut } from 'lucide-react';
import { getDocument, PDFWorker, type PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { t, tf } from '@/lib/i18n';
import { keepPlace, lastPlace } from '@/lib/media/verifiedFile';

const ZOOMS = [1, 1.5, 2, 3];
/** Phones give a page's canvas only so much memory. */
const MAX_PIXELS = 8_000_000;

/** One page: drawn when it comes near the screen, and let go when it leaves. */
function Page({ pdf, number, ratio, zoom, onSeen }: { pdf: PDFDocumentProxy; number: number; ratio: number; zoom: number; onSeen: (page: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [shape, setShape] = useState(ratio);
  const [text, setText] = useState('');
  const seen = useRef(onSeen);
  useEffect(() => { seen.current = onSeen; });

  useEffect(() => {
    if (!box.current) return;
    const watch = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      setNear(last.isIntersecting);
      if (last.intersectionRatio > 0.4 || last.intersectionRect.height > window.innerHeight * 0.4) seen.current(number);
    }, { threshold: [0, 0.2, 0.45, 0.7] });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [number]);

  useEffect(() => {
    if (!near || !canvas.current || !box.current) return;
    const target = canvas.current;
    const width = box.current.clientWidth;
    let stopped = false;
    let stop = () => {};
    void pdf.getPage(number).then(async (page) => {
      if (stopped) return;
      const plain = page.getViewport({ scale: 1 });
      setShape(plain.width / plain.height);
      const wanted = (width / plain.width) * Math.min(3, window.devicePixelRatio || 1);
      const scale = Math.min(wanted, Math.sqrt(MAX_PIXELS / (plain.width * plain.height)));
      const viewport = page.getViewport({ scale });
      target.width = Math.floor(viewport.width);
      target.height = Math.floor(viewport.height);
      const task = page.render({ canvas: target, viewport });
      stop = () => task.cancel();
      await task.promise;
      const words = await page.getTextContent();
      if (!stopped) setText(words.items.map((item) => 'str' in item ? item.str : '').join(' ').slice(0, 20_000));
    }).catch(() => { /* Turned away before it was drawn, or a broken page: it stays white. */ });
    return () => { stopped = true; stop(); target.width = target.height = 0; };
  }, [near, pdf, number, zoom]);

  return (
    <div ref={box} id={`pdf-page-${number}`} className="relative mx-auto overflow-hidden rounded-sm bg-white shadow-md" style={{ aspectRatio: shape }}>
      <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 size-full" />
      <p className="sr-only">{tf('Page {n}', { n: number })}. {text}</p>
    </div>
  );
}

export function PdfView({ file, name }: { file: Blob; name: string }) {
  const [pdf, setPdf] = useState<{ pages: PDFDocumentProxy; ratio: number }>();
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [page, setPage] = useState(1);

  useEffect(() => {
    let stopped = false;
    const port = new Worker(new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url), { type: 'module' });
    const worker = PDFWorker.create({ port });
    void (async () => {
      const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()), worker, enableXfa: false });
      const pages = await task.promise;
      const first = (await pages.getPage(1)).getViewport({ scale: 1 });
      if (!stopped) setPdf({ pages, ratio: first.width / first.height });
    })().catch(() => { if (!stopped) setFailed(true); });
    return () => { stopped = true; worker.destroy(); port.terminate(); };
  }, [file]);

  // Back to the page where reading stopped.
  useEffect(() => {
    const last = Number(lastPlace(name));
    if (pdf && last > 1) document.getElementById(`pdf-page-${last}`)?.scrollIntoView({ block: 'start' });
  }, [pdf, name]);

  if (failed) return <p className="p-8 text-center text-muted-foreground">{t('Could not open this file.')}</p>;
  if (!pdf) return <div role="status" aria-label={t('Loading')} className="p-4"><Skeleton className="mx-auto aspect-[1/1.4] w-full max-w-2xl" /></div>;
  const total = pdf.pages.numPages;
  return (
    <>
      <ScrollArea axis="both" className="min-h-0 flex-1 bg-muted/60">
        <div className="mx-auto max-w-3xl space-y-3 p-2 sm:p-4" style={ZOOMS[zoom] > 1 ? { width: `${ZOOMS[zoom] * 100}%`, maxWidth: 'none' } : undefined}>
          {Array.from({ length: total }, (_, index) => (
            <Page key={index} pdf={pdf.pages} number={index + 1} ratio={pdf.ratio} zoom={zoom} onSeen={(seen) => { setPage(seen); keepPlace(name, String(seen)); }} />
          ))}
        </div>
      </ScrollArea>
      <div className="flex shrink-0 items-center gap-1 border-t px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <span className="min-w-0 flex-1 ps-2 text-sm text-muted-foreground tabular-nums">{tf('{n} of {total}', { n: page, total })}</span>
        <Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Zoom out')} disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}><ZoomOut /></Button>
        <Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Zoom in')} disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}><ZoomIn /></Button>
      </div>
    </>
  );
}
