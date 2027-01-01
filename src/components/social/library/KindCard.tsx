import type { NostrEvent } from '@nostrify/nostrify';
import { Check, Copy, Download, ExternalLink, Eye, MapPin } from 'lucide-react';
import { Suspense, useState } from 'react';
import { Link } from 'react-router-dom';

import { BlobImage } from '@/components/media/BlobMedia';
import { TrackPlayer } from '@/components/media/TrackPlayer';
import { ArticleMarkdown } from '@/components/social/ArticleMarkdown';
import { LookCard } from '@/components/themes/LookCard';
import { ClosePeopleCard } from '@/components/social/ClosePeople';
import { BookButton } from '@/components/social/library/BookButton';
import { ColorMomentView } from '@/components/social/library/ColorMomentView';
import { OcarinaView } from '@/components/social/library/OcarinaView';
import { QuizResultView, QuizView } from '@/components/social/library/QuizView';
import { StationView } from '@/components/social/library/WeatherView';
import { WebxdcButton } from '@/components/social/library/WebxdcButton';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/useToast';
import { formatBytes } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { saveBlobUrl } from '@/lib/media/blobs';
import { highlightCode } from '@/lib/social/highlightCode';
import { bookFile } from '@/lib/social/books';
import { LOVE_LIST, TOP_PEOPLE } from '@/lib/social/closePeople';
import { COLOR_MOMENT } from '@/lib/social/colorMoment';
import { readObject } from '@/lib/social/object3d';
import { readSong } from '@/lib/social/ocarina';
import { QUIZ, QUIZ_RESULT } from '@/lib/social/quiz';
import { WEATHER_STATION } from '@/lib/social/weather';
import { webxdcOf } from '@/lib/social/webxdc';
import { APP, itemRoute, type LibraryCard, mapLink, parseLibraryItem } from '@/lib/social/library';
import { trackOf } from '@/lib/social/music';
import { topicRoute } from '@/lib/social/notes';
import { THEME_DEFINITION } from '@/lib/social/themes';
import { cn } from '@/lib/utils';
import { lazy } from '@/lib/lazy';

const PgnBoard = lazy(() => import('@/components/social/library/PgnBoard').then((module) => ({ default: module.PgnBoard })));
const ObjectView = lazy(() => import('@/components/social/library/ObjectView').then((module) => ({ default: module.ObjectView })));

const COLORS = {
  comment: 'text-muted-foreground italic',
  string: 'text-emerald-700 dark:text-emerald-400',
  number: 'text-sky-700 dark:text-sky-400',
  keyword: 'font-semibold text-violet-700 dark:text-violet-400',
  added: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  removed: 'bg-red-500/10 text-red-800 dark:text-red-300',
  place: 'text-sky-700 dark:text-sky-400',
};
/** A list shows this many lines of code; the item's own page shows them all. */
const CODE_LINES = 12;
const FILE_ROWS = 8;
const iconButton = 'size-8 shrink-0 rounded-full pointer-coarse:size-11';

function CopyButton({ value, label }: { value: string; label: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard.writeText(value).then(() => {
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }, () => toast({ title: t('Could not copy'), variant: 'destructive' }));
  return <Button type="button" variant="ghost" size="icon" className={iconButton} aria-label={label} onClick={copy}>{copied ? <Check /> : <Copy />}</Button>;
}

function CodeBlock({ code, focus }: { code: NonNullable<LibraryCard['code']>; focus?: boolean }) {
  const lines = code.text.split('\n');
  const text = focus || lines.length <= CODE_LINES ? code.text : lines.slice(0, CODE_LINES).join('\n');
  const pieces = highlightCode(text, code.language);
  const save = () => {
    const url = URL.createObjectURL(new Blob([code.text], { type: 'text/plain' }));
    // Without anything a file system reads as a path.
    saveBlobUrl(url, (code.name ?? 'code.txt').replace(/[\\/:*?"<>|]/g, '-').slice(0, 100));
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  return (
    <div className="mt-3 overflow-hidden rounded-xl border bg-muted/40">
      <div className="flex min-h-10 items-center gap-1 border-b ps-3 pe-1 text-sm">
        <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{code.language ?? code.name}</span>
        <CopyButton value={code.text} label={t('Copy code')} />
        <Button type="button" variant="ghost" size="icon" className={iconButton} aria-label={t('Save file')} onClick={save}><Download /></Button>
      </div>
      <ScrollArea asChild axis="x">
        <pre dir="ltr" className="p-3 text-[13px] leading-relaxed"><code>
          {pieces.map((piece, index) => piece.kind ? <span key={index} className={COLORS[piece.kind]}>{piece.text}</span> : piece.text)}
        </code></pre>
      </ScrollArea>
      {text.length < code.text.length && <p className="border-t px-3 py-2 text-xs text-muted-foreground">{tf('{n} lines', { n: lines.length })}</p>}
    </div>
  );
}

function Files({ files }: { files: NonNullable<LibraryCard['files']> }) {
  const [all, setAll] = useState(false);
  if (!files.length) return null;
  return (
    <section className="mt-4" aria-label={t('Files')}>
      <ul className="divide-y rounded-xl border text-sm">
        {(all ? files : files.slice(0, FILE_ROWS)).map((file, index) => (
          <li key={index} className="flex min-w-0 items-center gap-3 px-3 py-2">
            <bdi className="min-w-0 flex-1 truncate">{file.name}</bdi>
            {file.size && <span className="shrink-0 text-muted-foreground tabular-nums">{formatBytes(file.size)}</span>}
          </li>
        ))}
      </ul>
      {!all && files.length > FILE_ROWS && (
        <Button type="button" variant="ghost" size="sm" className="mt-1 rounded-full" onClick={() => setAll(true)}>{tf('Show all {n}', { n: files.length })}</Button>
      )}
    </section>
  );
}

function Hint({ text }: { text: string }) {
  const [shown, setShown] = useState(false);
  return shown
    ? <p dir="auto" className="mt-3 rounded-xl bg-muted px-3 py-2 text-sm">{text}</p>
    : <Button type="button" variant="outline" size="sm" className="mt-3 rounded-full pointer-coarse:h-11" onClick={() => setShown(true)}><Eye /> {t('Show hint')}</Button>;
}

/** A Library item: code, a wiki page, a podcast, an app, ... `focus` is its own page, with everything. */
export default function KindCard({ event, focus, className }: { event: NostrEvent; focus?: boolean; className?: string }) {
  if (event.kind === THEME_DEFINITION) return <LookCard event={event} focus={focus} className={className} />;
  if (event.kind === COLOR_MOMENT) return <ColorMomentView event={event} focus={focus} className={className} />;
  if (event.kind === TOP_PEOPLE || event.kind === LOVE_LIST) return <ClosePeopleCard event={event} focus={focus} className={className} />;
  if (event.kind === QUIZ_RESULT) return <QuizResultView event={event} className={className} />;
  const card = parseLibraryItem(event);
  if (!card) return null;
  const book = bookFile(event);
  const app = webxdcOf(event);
  const track = trackOf(event);
  const object = readObject(event);
  const song = readSong(event);
  const long = focus && card.body?.trim();
  const picture = focus ? 'size-20' : 'size-14';
  return (
    <div className={cn('mt-1', className)}>
      {!song && <div className="flex items-start gap-3">
        {card.image && (
          <BlobImage src={card.image} variant={focus ? 'photo' : 'avatar'} className={cn('shrink-0 overflow-hidden rounded-xl bg-muted', picture)}
            imgClassName={cn('size-full', event.kind === APP ? 'object-contain' : 'object-cover')} fallback={<span className={cn('block shrink-0 rounded-xl bg-muted', picture)} />} />
        )}
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 text-xs font-medium text-muted-foreground">
            {card.type}
            {card.status && <span className="rounded-full bg-muted px-2 py-0.5 text-foreground">{card.status}</span>}
          </p>
          <p dir="auto" className={cn('leading-snug font-semibold wrap-anywhere', focus ? 'text-xl' : 'line-clamp-2 text-base')}>{card.title}</p>
          {card.summary && !long && (
            <p dir="auto" className={cn('mt-1 text-[15px] leading-normal whitespace-pre-line text-muted-foreground wrap-anywhere', !focus && 'line-clamp-3')}>{card.summary}</p>
          )}
        </div>
      </div>}

      {book && <BookButton file={book} className="mt-3" />}
      {app && <WebxdcButton app={app} className="mt-3" />}
      {track && <div className="mt-3"><TrackPlayer track={track} /></div>}
      {song && <OcarinaView id={event.id} song={song} focus={focus} />}
      {object && (
        <Suspense fallback={<Skeleton className={cn('mt-3 w-full rounded-2xl', focus ? 'aspect-square max-h-[70vh]' : 'aspect-[4/3]')} />}>
          <ObjectView object={object} author={event.pubkey} name={card.title} focus={focus} to={itemRoute(event)} className="mt-3" />
        </Suspense>
      )}
      {card.pgn && <Suspense fallback={<Skeleton className="mt-3 aspect-square w-full max-w-sm rounded-lg" />}><PgnBoard pgn={card.pgn} /></Suspense>}
      {card.code && <CodeBlock code={card.code} focus={focus} />}

      {card.facts.length > 0 && (
        <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {card.facts.map((fact, index) => (
            <div key={index} className="flex max-w-full min-w-0 gap-1.5">
              <dt className="shrink-0 text-muted-foreground">{fact.label}</dt>
              <dd className={cn('min-w-0 font-medium', focus ? 'wrap-anywhere' : 'truncate')}>
                {fact.to ? <Link to={fact.to} className="text-amber-700 hover:underline dark:text-amber-400"><bdi>{fact.value}</bdi></Link> : <bdi>{fact.value}</bdi>}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {focus && event.kind === QUIZ && <QuizView event={event} />}
      {focus && event.kind === WEATHER_STATION && <StationView event={event} />}

      {(card.links.length > 0 || (card.place && event.kind !== WEATHER_STATION)) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {card.links.filter((link, index) => card.links.findIndex((other) => other.href === link.href) === index).map((link) => (
            <Button key={link.href} asChild variant="secondary" size="sm" className="max-w-full rounded-full pointer-coarse:h-11">
              <a href={link.href} target="_blank" rel="noopener noreferrer"><ExternalLink /> <span className="truncate">{link.label}</span></a>
            </Button>
          ))}
          {card.place && (
            <Button asChild variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11">
              <a href={mapLink(card.place)} target="_blank" rel="noopener noreferrer"><MapPin /> {t('Map')}</a>
            </Button>
          )}
        </div>
      )}

      {focus && card.copies.map(({ label, value }) => (
        <div key={label + value} className="mt-2 flex min-w-0 items-center gap-2 rounded-xl border py-1 ps-3 pe-1 text-sm">
          <span className="shrink-0 text-muted-foreground">{label}</span>
          <code dir="ltr" className="min-w-0 flex-1 truncate font-mono text-xs">{value}</code>
          <CopyButton value={value} label={tf('Copy {name}', { name: label })} />
        </div>
      ))}
      {focus && card.hint && <Hint text={card.hint} />}
      {long && <div className="mt-4 [&>div]:text-base"><ArticleMarkdown content={card.body!} emojiTags={event.tags} /></div>}
      {focus && card.files && <Files files={card.files} />}
      {focus && !!card.items?.length && (
        <ul className="mt-4 divide-y rounded-xl border text-sm">
          {card.items.map((item) => (
            <li key={item.to}>
              <Link to={item.to} dir="auto" className="block px-3 py-2.5 font-medium wrap-anywhere hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">{item.label}</Link>
            </li>
          ))}
        </ul>
      )}
      {focus && card.topics.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label={t('Topics')}>
          {card.topics.map((topic) => <li key={topic}><Link to={topicRoute(topic)} className="rounded-full bg-muted px-3 py-1 text-sm font-medium hover:bg-accent">#{topic}</Link></li>)}
        </ul>
      )}
    </div>
  );
}
