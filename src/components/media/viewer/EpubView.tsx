import { ChevronLeft, ChevronRight, List } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { drawNodes, READING } from '@/components/media/viewer/drawNodes';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { type Epub, openEpub, readChapter } from '@/lib/epub';
import { t, tf } from '@/lib/i18n';
import type { PlainNode } from '@/lib/plainNodes';
import { keepPlace, lastPlace } from '@/lib/media/verifiedFile';

const SIZES = ['text-base', 'text-lg', 'text-xl', 'text-2xl'];
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };
/** Keeps the book's own names apart from the page's. */
const anchor = (id: string) => `book-${id}`;

function BookImage({ book, path, alt }: { book: Epub; path: string; alt?: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let url: string | undefined;
    let stopped = false;
    const type = TYPES[path.split('.').at(-1)?.toLowerCase() ?? ''];
    if (type) book.zip.read(path).then((bytes) => {
      if (stopped) return;
      url = URL.createObjectURL(new Blob([bytes], { type }));
      setSrc(url);
    }, () => {});
    return () => { stopped = true; if (url) URL.revokeObjectURL(url); };
  }, [book, path]);
  return src ? <img src={src} alt={alt ?? ''} className="mx-auto my-4 max-h-[80dvh] max-w-full rounded-lg object-contain" /> : null;
}

/** An EPUB book, one chapter at a time, in the app's own look. */
export function EpubView({ file, name }: { file: Blob; name: string }) {
  const [book, setBook] = useState<Epub>();
  const [at, setAt] = useState(0);
  const [nodes, setNodes] = useState<PlainNode[]>();
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState(1);
  const top = useRef<HTMLDivElement>(null);
  const fragment = useRef<string>(undefined);

  useEffect(() => {
    let stopped = false;
    openEpub(file).then((opened) => {
      if (stopped) return;
      setAt(Math.min(opened.chapters.length - 1, Math.max(0, Number(lastPlace(name)) || 0)));
      setBook(opened);
    }, () => { if (!stopped) setFailed(true); });
    return () => { stopped = true; };
  }, [file, name]);

  useEffect(() => {
    if (!book) return;
    let stopped = false;
    readChapter(book, book.chapters[at].path).then((read) => { if (!stopped) { setNodes(read); keepPlace(name, String(at)); } }, () => { if (!stopped) setNodes([]); });
    return () => { stopped = true; };
  }, [book, at, name]);

  useEffect(() => {
    if (!nodes) return;
    const target = fragment.current && document.getElementById(anchor(fragment.current));
    fragment.current = undefined;
    (target || top.current)?.scrollIntoView({ block: 'start' });
  }, [nodes]);

  if (failed) return <p className="p-8 text-center text-muted-foreground">{t('Could not open this book.')}</p>;
  if (!book) return <div role="status" aria-label={t('Loading')} className="space-y-3 p-6"><Skeleton className="h-7 w-1/2" />{[0, 1, 2, 3].map((row) => <Skeleton key={row} className="h-4 w-full" />)}</div>;

  const go = (path: string, to?: string) => {
    const index = book.chapters.findIndex((chapter) => chapter.path === path);
    if (index === at) { document.getElementById(anchor(to ?? ''))?.scrollIntoView({ block: 'start' }); return; }
    if (index < 0) return;
    fragment.current = to;
    setAt(index);
  };
  return (
    <>
      <ScrollArea className="min-h-0 flex-1">
        <div ref={top} />
        <article dir={book.rtl ? 'rtl' : 'auto'} className={`mx-auto max-w-2xl px-5 py-8 ${SIZES[size]} ${READING}`}>
          {nodes && drawNodes(nodes, {
            anchor,
            image: (node, key) => <BookImage key={key} book={book} path={node.image!} alt={node.alt} />,
            inside: (node, id, children, key) => <button key={key} id={id} type="button" className="inline text-start text-amber-700 underline underline-offset-2 dark:text-amber-400" onClick={() => go(node.to!.path, node.to!.fragment)}>{children}</button>,
          })}
        </article>
      </ScrollArea>
      <nav aria-label={t('Chapters')} className="flex shrink-0 items-center gap-1 border-t px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Previous chapter')} disabled={at === 0} onClick={() => setAt(at - 1)}><ChevronLeft className="rtl:rotate-180" /></Button>
        {book.contents.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Contents')} title={t('Contents')}><List /></Button></DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="max-h-80 w-72">
              {book.contents.map((entry, index) => <DropdownMenuItem key={index} dir="auto" onSelect={() => go(entry.path, entry.fragment)}><span className="truncate">{entry.title}</span></DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <span className="min-w-0 flex-1 text-center text-sm text-muted-foreground tabular-nums">{tf('{n} of {total}', { n: at + 1, total: book.chapters.length })}</span>
        <Button type="button" variant="ghost" size="icon" className="rounded-full text-sm pointer-coarse:size-11" aria-label={t('Smaller text')} disabled={size === 0} onClick={() => setSize(size - 1)}>A</Button>
        <Button type="button" variant="ghost" size="icon" className="rounded-full text-xl pointer-coarse:size-11" aria-label={t('Larger text')} disabled={size === SIZES.length - 1} onClick={() => setSize(size + 1)}>A</Button>
        <Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Next chapter')} disabled={at === book.chapters.length - 1} onClick={() => setAt(at + 1)}><ChevronRight className="rtl:rotate-180" /></Button>
      </nav>
    </>
  );
}
