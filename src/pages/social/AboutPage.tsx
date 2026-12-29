import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSeoMeta } from '@unhead/react';
import { BookOpen, ExternalLink, Globe, Landmark, Play, Search, Share2, Star } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { HeaderBack } from '@/components/HeaderBack';
import { LoadingRows } from '@/components/loading/ContentSkeletons';
import { BlobImage } from '@/components/media/BlobMedia';
import { drawNodes, READING } from '@/components/media/viewer/drawNodes';
import { FeedEmpty } from '@/components/social/FeedList';
import { LibraryDialog } from '@/components/social/library/LibraryDialog';
import { PostCard } from '@/components/social/PostCard';
import { ComposeDialog, PostComposer } from '@/components/social/PostComposer';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { useAbout } from '@/hooks/useAbout';
import { useBack } from '@/hooks/useBack';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDebounced } from '@/hooks/useProfileSearch';
import { usePostStats } from '@/hooks/useSocial';
import { language, t, tf } from '@/lib/i18n';
import { type AboutItem, archiveAddress, itemPath, readAbout, subjectOf } from '@/lib/social/about';
import { BOOK_REVIEW } from '@/lib/social/books';
import { bookReviewForm, type LibraryForm } from '@/lib/social/libraryForms';
import { type Page, readArchive, readBook, readWikipedia, searchArchive, searchBooks, searchWikipedia } from '@/lib/social/reading';
import { cn } from '@/lib/utils';
import NotFound from '@/pages/NotFound';

const SOURCES = ['wikipedia', 'archive', 'isbn'] as const;
type SourceId = (typeof SOURCES)[number];
const ICONS = { wikipedia: Globe, archive: Landmark, isbn: BookOpen };
const sourceName = (id: SourceId) => id === 'wikipedia' ? t('Wikipedia') : id === 'archive' ? t('Internet Archive') : t('Books');
const chip = (on: boolean) => cn('h-8 shrink-0 rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors pointer-coarse:h-11 pointer-coarse:px-4',
  on ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground');

/** Wikipedia, the Internet Archive and books, read and talked about here. */
export function AboutPage() {
  const { type, '*': rest = '' } = useParams();
  const item = useMemo(() => readAbout(type, rest), [type, rest]);
  if (!type) return <SearchPage />;
  return item ? <ItemPage key={itemPath(item)} item={item} /> : <NotFound />;
}

function SearchPage() {
  const [params, setParams] = useSearchParams();
  const source = SOURCES.find((id) => id === params.get('in')) ?? 'wikipedia';
  const own = language();
  const lang = params.get('lang') === 'en' ? 'en' : own;
  const typed = params.get('q') ?? '';
  const words = useDebounced(typed.trim(), 350);
  const change = (next: Record<string, string>) => setParams((now) => { const changed = new URLSearchParams(now); for (const [key, value] of Object.entries(next)) if (value) changed.set(key, value); else changed.delete(key); return changed; }, { replace: true });
  const found = useQuery({
    queryKey: ['reading-search', source, lang, words], enabled: words.length > 1, staleTime: 10 * 60_000, placeholderData: keepPreviousData,
    queryFn: ({ signal }) => source === 'wikipedia' ? searchWikipedia(lang, words, signal) : source === 'archive' ? searchArchive(words, signal) : searchBooks(words, signal),
  });
  const Icon = ICONS[source];
  useSeoMeta({ title: `${t('Look it up')} · nostr.buzz` });
  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center px-4 sm:px-6"><h1 className="truncate font-display text-xl font-bold">{t('Look it up')}</h1></div>
        <div className="px-4 pb-3 sm:px-6">
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={typed} dir="auto" className="rounded-full ps-9" placeholder={source === 'isbn' ? t('Title, author or ISBN') : t('Search')} aria-label={t('Search')} onChange={(event) => change({ q: event.target.value })} />
          </div>
        </div>
        <ScrollArea asChild axis="x">
          <div role="group" aria-label={t('Look it up')} className="flex gap-2 px-4 pb-3 sm:px-6">
            {SOURCES.map((id) => <button key={id} type="button" aria-pressed={id === source} className={chip(id === source)} onClick={() => change({ in: id })}>{sourceName(id)}</button>)}
            {source === 'wikipedia' && own !== 'en' && <button type="button" aria-pressed={lang === 'en'} className={cn(chip(lang === 'en'), 'ms-auto')} onClick={() => change({ lang: lang === 'en' ? '' : 'en' })}>English</button>}
          </div>
        </ScrollArea>
      </SocialHeader>
      {words.length < 2 ? <FeedEmpty>{t('Find an article, a film or a book, and see what people say about it.')}</FeedEmpty>
        : found.isError ? <FeedEmpty>{t("Couldn't load. Try again.")}</FeedEmpty>
        : !found.data ? <LoadingRows count={6} />
        : !found.data.length ? <FeedEmpty>{t('Nothing found.')}</FeedEmpty> : (
          <ul className={cn('divide-y motion-safe:transition-opacity', found.isPlaceholderData && 'opacity-60')}>
            {found.data.map((row) => (
              <li key={itemPath(row.item)}>
                <Link to={itemPath(row.item)} className="flex items-center gap-3 px-4 py-3 hover:bg-accent/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
                  <Thumb image={row.image} icon={<Icon className="size-6" />} tall={source === 'isbn'} />
                  <span className="min-w-0 flex-1">
                    <bdi className="line-clamp-2 font-semibold">{row.title}</bdi>
                    {row.line && <bdi className="line-clamp-2 text-sm text-muted-foreground">{row.line}</bdi>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
    </>
  );
}

function Thumb({ image, icon, tall, large }: { image?: string; icon: React.ReactNode; tall?: boolean; large?: boolean }) {
  return (
    <span className={cn('grid shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground', large ? 'w-28' : 'w-14', tall ? 'aspect-[2/3]' : 'aspect-square')}>
      {image ? <BlobImage src={image} variant="avatar" className="size-full" imgClassName="size-full object-cover" fallback={icon} /> : icon}
    </span>
  );
}

function ItemPage({ item }: { item: AboutItem }) {
  const back = useBack('/social/about');
  const { user } = useCurrentUser();
  const [sharing, setSharing] = useState(false);
  const [form, setForm] = useState<LibraryForm>();
  const subject = subjectOf(item);
  const address = item.type === 'isbn' ? `https://openlibrary.org/isbn/${item.isbn}` : subject.id;
  const page = useQuery({
    queryKey: ['reading', itemPath(item)], staleTime: 60 * 60_000, retry: 1,
    queryFn: ({ signal }): Promise<Page> => item.type === 'wikipedia' ? readWikipedia(item.lang, item.title, signal) : item.type === 'archive' ? readArchive(item.id, signal) : readBook(item.isbn, signal),
  });
  const said = useAbout(subject);
  const stats = usePostStats(said.events.map((event) => event.id));
  const title = page.data?.title ?? (item.type === 'wikipedia' ? item.title : item.type === 'archive' ? item.id : item.isbn);
  const reviewed = said.events.some((event) => event.kind === BOOK_REVIEW && event.pubkey === user?.pubkey);
  const Icon = ICONS[item.type];
  useSeoMeta({ title: `${title} · nostr.buzz` });
  const toTalk = () => document.getElementById('talk')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });

  return (
    <>
      <SocialHeader>
        <div className="flex min-h-14 items-center gap-2 px-2 py-1">
          <HeaderBack onClick={back} />
          <div className="min-w-0 flex-1 leading-tight">
            <h1 className="truncate font-display text-lg font-bold" dir="auto">{title}</h1>
            <p className="truncate text-sm text-muted-foreground">{sourceName(item.type)}</p>
          </div>
          {user && <Button variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11" aria-label={t('Share')} title={t('Share')} onClick={() => setSharing(true)}><Share2 /></Button>}
          <Button asChild variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11"><a href={address} target="_blank" rel="noopener noreferrer nofollow" aria-label={t('Open site')} title={t('Open site')}><ExternalLink /></a></Button>
        </div>
      </SocialHeader>

      <div className="flex gap-4 px-4 pt-5 sm:px-6">
        {page.isLoading ? <Skeleton className={cn('w-28 rounded-lg', item.type === 'isbn' ? 'aspect-[2/3]' : 'aspect-square')} /> : <Thumb image={page.data?.image} icon={<Icon className="size-9" />} tall={item.type === 'isbn'} large />}
        <div className="min-w-0 flex-1">
          <p dir="auto" className="font-display text-2xl leading-tight font-extrabold wrap-anywhere">{title}</p>
          {page.data?.line && <p dir="auto" className="mt-1 text-muted-foreground wrap-anywhere">{page.data.line}</p>}
          {!!page.data?.facts?.length && <p className="mt-1 text-sm text-muted-foreground"><bdi>{page.data.facts.join(' · ')}</bdi></p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {item.type === 'isbn' && user && !reviewed && <Button size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => setForm(bookReviewForm(item.isbn))}><Star /> {t('Review')}</Button>}
            {item.type === 'wikipedia' && <Button size="sm" variant="secondary" className="rounded-full pointer-coarse:h-11" onClick={toTalk}>{said.events.length ? tf('Comments ({n})', { n: said.events.length }) : t('Comment')}</Button>}
          </div>
        </div>
      </div>

      {page.isError ? <FeedEmpty>{t("Couldn't load. Try again.")}</FeedEmpty> : page.isLoading ? <div className="space-y-3 px-4 py-6 sm:px-6">{[0, 1, 2, 3, 4].map((row) => <Skeleton key={row} className="h-4 w-full" />)}</div> : (
        <>
          {item.type === 'archive' && <ArchivePlayer id={item.id} title={title} />}
          {page.data?.text && <p dir="auto" className="px-4 py-5 leading-relaxed whitespace-pre-line wrap-anywhere sm:px-6">{page.data.text.slice(0, 6000)}</p>}
          {item.type === 'wikipedia' && page.data?.nodes && <Article lang={item.lang} nodes={page.data.nodes} address={address} />}
        </>
      )}

      <section id="talk" aria-label={t('Comments')} className="mt-5 scroll-mt-16 border-t">
        <h2 className="px-4 pt-4 font-display text-xl font-bold sm:px-6">{item.type === 'isbn' ? t('Reviews and comments') : t('Comments')}</h2>
        {user && <PostComposer about={subject} className="border-b" />}
        {said.isLoading && !said.events.length ? <LoadingRows count={3} />
          : said.events.length ? said.events.map((event) => <PostCard key={event.id} event={event} stats={stats} />)
          : <FeedEmpty>{t('Nobody said anything yet.')}</FeedEmpty>}
      </section>
      {sharing && <ComposeDialog open onOpenChange={setSharing} initialText={`\n\n${address}`} />}
      {form && <LibraryDialog form={form} onClose={() => setForm(undefined)} />}
    </>
  );
}

/** The Archive's own player, in a frame of its own site, once asked for. */
function ArchivePlayer({ id, title }: { id: string; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mx-4 mt-5 overflow-hidden rounded-2xl border bg-black sm:mx-6">
      {open ? <iframe src={`https://archive.org/embed/${id}`} title={title} allow="fullscreen; autoplay" allowFullScreen referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-popups allow-forms" className="aspect-[4/3] w-full border-0" />
        : <button type="button" onClick={() => setOpen(true)} className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 text-white focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"><span className="grid size-16 place-items-center rounded-full bg-primary text-primary-foreground"><Play className="size-7 fill-current" /></span><span className="text-sm">{archiveAddress(id).slice(8, 19)}</span></button>}
    </div>
  );
}

function Article({ lang, nodes, address }: { lang: string; nodes: NonNullable<Page['nodes']>; address: string }) {
  const anchor = (id: string) => `wiki-${id}`;
  // A long article takes a moment to draw: the page around it is there first.
  const [ready, setReady] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setReady(true)); return () => clearTimeout(timer); }, []);
  const drawn = useMemo(() => ready && drawNodes(nodes, {
    anchor,
    image: (node, key) => <img key={key} src={node.image} alt={node.alt ?? ''} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="my-3 max-h-[70dvh] max-w-full rounded-lg bg-white object-contain" />,
    inside: ({ to }, id, children, key) => !to ? null : to.path
      ? <Link key={key} id={id} to={itemPath({ type: 'wikipedia', lang, title: to.path })}>{children}</Link>
      : <button key={key} id={id} type="button" className="inline text-start underline" onClick={() => document.getElementById(anchor(to.fragment ?? ''))?.scrollIntoView({ block: 'start' })}>{children}</button>,
  }), [nodes, lang, ready]);
  return (
    <>
      <ScrollArea asChild axis="x">
        <article dir="auto" lang={lang} className={cn('px-4 py-4 text-[17px] sm:px-6 [&_a]:text-amber-700 [&_a]:underline-offset-2 hover:[&_a]:underline dark:[&_a]:text-amber-400 [&_figcaption]:text-sm [&_figcaption]:text-muted-foreground [&_table]:my-4 [&_table]:text-sm', READING)}>{drawn}</article>
      </ScrollArea>
      <p className="px-4 text-sm text-muted-foreground sm:px-6">{t('From Wikipedia, CC BY-SA 4.0.')} <a href={address} target="_blank" rel="noopener noreferrer" className="underline">{t('Authors')}</a></p>
    </>
  );
}
