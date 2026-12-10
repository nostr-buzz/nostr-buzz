import type { NostrMetadata } from '@nostrify/nostrify';
import { useSeoMeta } from '@unhead/react';
import { Download, Feather, Loader2, Pause, Play, RotateCcw, Share2, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';

import { LoginArea } from '@/components/auth/LoginArea';
import { BeeMark } from '@/components/brand/Brand';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { ComposeDialog } from '@/components/social/PostComposer';
import { SocialHeader } from '@/components/social/SocialLayout';
import { ZapTierMark } from '@/components/social/ZapTierPicker';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useAuthor } from '@/hooks/useAuthor';
import { useBack } from '@/hooks/useBack';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { useWrapped } from '@/hooks/useWrapped';
import { displayName } from '@/lib/format';
import { direction, locale, t, tf } from '@/lib/i18n';
import { saveBlobUrl } from '@/lib/media/blobs';
import { usePageShown } from '@/lib/pageShown';
import { sanitizeUrl } from '@/lib/sanitize';
import { type WrappedStats, wrappedSeason } from '@/lib/social/wrapped';
import { drawWrapped } from '@/lib/social/wrappedImage';
import { cn } from '@/lib/utils';

import './wrapped.css';

type SlideKey = 'intro' | 'posts' | 'zaps' | 'friends' | 'emoji' | 'share';

/** How long each part stays before the next (the last one stays). */
const SECONDS: Record<SlideKey, number> = { intro: 4.5, posts: 6, zaps: 7, friends: 6.5, emoji: 5, share: 0 };

/** Each part's colours: honey first, warm to cool, back to honey for the picture. */
const BACKGROUND: Record<SlideKey, string> = {
  intro: 'bg-[radial-gradient(120%_80%_at_80%_0%,#fbbf24_0%,#d97706_35%,#451a03_100%)]',
  posts: 'bg-[radial-gradient(110%_80%_at_0%_100%,#fb923c_0%,#c2410c_40%,#2a0f02_100%)]',
  zaps: 'bg-[radial-gradient(110%_70%_at_50%_0%,#facc15_0%,#a16207_38%,#1c1203_100%)]',
  friends: 'bg-[radial-gradient(120%_80%_at_100%_100%,#f472b6_0%,#9d174d_40%,#22040f_100%)]',
  emoji: 'bg-[radial-gradient(120%_80%_at_0%_0%,#a78bfa_0%,#6d28d9_40%,#14062b_100%)]',
  share: 'bg-[radial-gradient(120%_70%_at_50%_0%,#78350f_0%,#1d1308_60%,#0c0803_100%)]',
};

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const yearLabel = (year: number) => new Intl.NumberFormat(locale(), { useGrouping: false }).format(year);

/** A number that counts up when it comes on screen. */
function CountUp({ value, className }: { value: number; className?: string }) {
  const [shown, setShown] = useState(() => reducedMotion() ? value : 0);
  useEffect(() => {
    if (reducedMotion()) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / 1400);
      setShown(Math.round(value * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <span className={cn('tabular-nums', className)}>{new Intl.NumberFormat(locale()).format(reducedMotion() ? value : shown)}</span>;
}

/** Your year on Nostr: a short story about it, then a picture to share. */
export default function WrappedPage() {
  const { user } = useCurrentUser();
  const back = useBack('/social');
  const year = wrappedSeason() ?? new Date().getFullYear();
  useSeoMeta({ title: tf('Wrapped {year} · nostr.buzz', { year: yearLabel(year) }) });

  if (!user) {
    return (
      <>
        <SocialHeader>
          <div className="flex h-14 items-center px-4 sm:px-6"><h1 className="font-display text-xl font-bold">{tf('Wrapped {year}', { year: yearLabel(year) })}</h1></div>
        </SocialHeader>
        <div className="p-4 sm:p-6">
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center gap-4 px-8 py-12 text-center">
              <BeeMark className="size-20" />
              <p className="max-w-sm text-muted-foreground">{t('Join to see your year on Nostr.')}</p>
              <LoginArea className="max-w-60" />
            </CardContent>
          </Card>
        </div>
      </>
    );
  }
  return <WrappedStory key={user.pubkey} pubkey={user.pubkey} year={year} onClose={back} />;
}

/** The story of one person's year, over the page. */
export function WrappedStory({ pubkey, year, onClose }: { pubkey: string; year: number; onClose: () => void }) {
  const wrapped = useWrapped(pubkey, year);
  const shown = usePageShown();
  const stats = wrapped.data;
  const slides = useMemo<SlideKey[]>(() => {
    if (!stats) return ['intro'];
    return [
      'intro',
      'posts',
      ...(stats.received.zaps || stats.sent.zaps ? ['zaps' as const] : []),
      ...(stats.friends.length ? ['friends' as const] : []),
      ...(stats.emoji ? ['emoji' as const] : []),
      'share',
    ];
  }, [stats]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  /** The picture on its way into a new post, written in the post dialog first. */
  const [posting, setPosting] = useState<readonly File[] | null>(null);
  const [held, setHeld] = useState(false);
  const press = useRef<{ at: number } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const rtl = direction() === 'rtl';
  const current = slides[Math.min(index, slides.length - 1)];
  const last = current === 'share';
  const waiting = !stats;

  const next = () => setIndex((value) => Math.min(value + 1, slides.length - 1));
  const previous = () => setIndex((value) => Math.max(value - 1, 0));

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest('button, a')) return;
    press.current = { at: performance.now() };
    setHeld(true);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const started = press.current;
    press.current = null;
    setHeld(false);
    // A long press only paused; a tap moves: the reading start's third goes back.
    if (!started || performance.now() - started.at > 300) return;
    const box = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - box.left) / box.width;
    if (rtl ? fraction > 0.67 : fraction < 0.33) previous();
    else next();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowRight') (rtl ? previous : next)();
    else if (event.key === 'ArrowLeft') (rtl ? next : previous)();
    else if (event.key === ' ' && !(event.target as Element).closest('button, a')) setPaused((value) => !value);
    else return;
    event.preventDefault();
  };

  // The story is drawn over the whole window, outside its page, so hiding the page leaves it
  // on screen; and a hidden page runs no effects, so the dialog could not close itself either.
  if (!shown) return null;
  return (
    <>
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm" />
        <Dialog.Content aria-describedby={hintId} onKeyDown={onKeyDown}
          onOpenAutoFocus={(event) => {
            // The story itself takes focus (arrow keys work at once), not its first button.
            event.preventDefault();
            frame.current?.focus({ preventScroll: true });
          }}
          className="fixed inset-0 z-50 flex items-center justify-center outline-none">
          <Dialog.Title className="sr-only">{tf('Wrapped {year}', { year: yearLabel(year) })}</Dialog.Title>
          <p id={hintId} className="sr-only">{t('Tap or use the arrow keys to move. Hold to pause.')}</p>
          <div
            ref={frame}
            tabIndex={-1}
            className="wrapped-frame relative isolate h-dvh outline-none w-full touch-manipulation overflow-hidden text-white select-none sm:h-[min(92dvh,52rem)] sm:max-w-[26rem] sm:rounded-[2rem] sm:shadow-2xl"
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={() => { press.current = null; setHeld(false); }}
            onContextMenu={(event) => event.preventDefault()}
          >
            <div key={current} className={cn('wrapped-backdrop absolute inset-0 -z-10', BACKGROUND[current])} aria-hidden="true" />

            <header className="absolute inset-x-0 top-0 z-10 px-3 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
              <div className="flex gap-1" aria-hidden="true">
                {slides.map((key, position) => (
                  <span key={key} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
                    <span
                      className={cn('block h-full rounded-full bg-white', position < index || (position === index && last) ? 'w-full' : position === index ? 'wrapped-fill' : 'w-0')}
                      style={position === index && !last ? { animationDuration: `${SECONDS[key]}s`, animationPlayState: paused || held || waiting ? 'paused' : 'running' } : undefined}
                      onAnimationEnd={position === index && !last ? next : undefined}
                    />
                  </span>
                ))}
              </div>
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <BeeMark className="size-7" />
                  {tf('Wrapped {year}', { year: yearLabel(year) })}
                </span>
                <span className="flex items-center gap-1">
                  {!last && (
                    <button type="button" onClick={() => setPaused((value) => !value)} aria-label={paused ? t('Play') : t('Pause')}
                      className="grid size-11 place-items-center rounded-full hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
                      {paused ? <Play className="size-5 fill-current" /> : <Pause className="size-5 fill-current" />}
                    </button>
                  )}
                  <Dialog.Close asChild>
                    <button type="button" aria-label={t('Close')}
                      className="grid size-11 place-items-center rounded-full hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
                      <X className="size-6" />
                    </button>
                  </Dialog.Close>
                </span>
              </div>
            </header>

            <div key={`slide-${current}`} aria-live="polite" className="wrapped-slide absolute inset-0 flex flex-col justify-center px-7 pt-24 pb-16">
              {current === 'intro' && <IntroSlide year={year} loading={wrapped.isPending} failed={wrapped.isError} onRetry={() => void wrapped.refetch()} />}
              {current === 'posts' && stats && <PostsSlide stats={stats} />}
              {current === 'zaps' && stats && <ZapsSlide stats={stats} />}
              {current === 'friends' && stats && <FriendsSlide friends={stats.friends} />}
              {current === 'emoji' && stats?.emoji && <EmojiSlide emoji={stats.emoji.emoji} count={stats.emoji.count} />}
              {current === 'share' && stats && <ShareSlide stats={stats} pubkey={pubkey} onReplay={() => setIndex(0)} onPost={(file) => setPosting([file])} />}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    {/* Beside the story, not inside it: typing and taps in the post stay out of the story's
        keys and taps. Back on the last slide once posted or closed. */}
    {posting && <ComposeDialog open initialFiles={posting} onOpenChange={(open) => !open && setPosting(null)} />}
    </>
  );
}

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="wrapped-rise text-lg font-semibold text-white/80">{children}</p>;
}

function IntroSlide({ year, loading, failed, onRetry }: { year: number; loading: boolean; failed: boolean; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center text-center">
      <BeeMark wiggle className="wrapped-pop size-36 drop-shadow-[0_12px_30px_rgba(0,0,0,0.35)]" />
      <p className="wrapped-rise mt-6 text-lg font-semibold text-white/85">{t('Your year on Nostr')}</p>
      <h2 className="wrapped-rise mt-1 font-display text-7xl leading-none font-extrabold tracking-tight [animation-delay:120ms]">{yearLabel(year)}</h2>
      <div className="mt-10 min-h-12" role="status">
        {failed ? (
          <div className="flex flex-col items-center gap-3">
            <p className="text-white/85">{t('Could not gather your year.')}</p>
            <Button type="button" variant="secondary" className="rounded-full" onClick={onRetry}><RotateCcw />{t('Try again')}</Button>
          </div>
        ) : loading ? (
          <p className="flex items-center gap-2 text-white/85"><Loader2 aria-hidden="true" className="size-5 motion-safe:animate-spin" />{t('Gathering your year')}</p>
        ) : null}
      </div>
    </div>
  );
}

function PostsSlide({ stats }: { stats: WrappedStats }) {
  const number = new Intl.NumberFormat(locale());
  const month = stats.busiestMonth === undefined ? undefined
    : new Intl.DateTimeFormat(locale(), { month: 'long', calendar: 'gregory' }).format(new Date(stats.year, stats.busiestMonth, 15));
  return (
    <div>
      <Eyebrow>{t('You posted')}</Eyebrow>
      <p className="wrapped-rise mt-2 font-display text-8xl leading-none font-extrabold tracking-tight [animation-delay:100ms]"><CountUp value={stats.posts} /></p>
      <p className="wrapped-rise mt-2 text-2xl font-bold [animation-delay:200ms]">{stats.posts === 1 ? t('post') : t('posts')}</p>
      <p className="wrapped-rise mt-8 text-xl text-white/85 [animation-delay:500ms]">{tf('and {n} replies', { n: number.format(stats.replies) })}</p>
      {stats.likes > 0 && <p className="wrapped-rise mt-1 text-xl text-white/85 [animation-delay:650ms]">{tf('{n} likes given', { n: number.format(stats.likes) })}</p>}
      {month && (
        <p className="wrapped-rise mt-10 inline-flex rounded-full bg-white/15 px-4 py-2 text-base font-semibold backdrop-blur [animation-delay:900ms]">
          {tf('Busiest month: {month}', { month })}
        </p>
      )}
    </div>
  );
}

function ZapsSlide({ stats }: { stats: WrappedStats }) {
  const { received, sent } = stats;
  const number = new Intl.NumberFormat(locale());
  return (
    <div>
      <ZapTierMark sats={received.biggest?.sats ?? Math.max(sent.sats, 21)} live className="wrapped-pop mb-6 size-20 rounded-3xl shadow-xl" iconClassName="size-10" />
      <Eyebrow>{t('Zaps came your way')}</Eyebrow>
      <p className="wrapped-rise mt-2 font-display text-7xl leading-none font-extrabold tracking-tight [animation-delay:100ms]"><CountUp value={received.sats} /></p>
      <p className="wrapped-rise mt-2 text-2xl font-bold [animation-delay:200ms]">{tf('sats from {n} zaps', { n: number.format(received.zaps) })}</p>
      {received.biggest && (
        <p className="wrapped-rise mt-6 flex flex-wrap items-center gap-x-1.5 text-lg text-white/85 [animation-delay:500ms]">
          <span>{tf('Biggest: {sats} sats', { sats: number.format(received.biggest.sats) })}</span>
          {received.biggest.from && <><span>{t('from')}</span><AuthorName pubkey={received.biggest.from} className="min-w-0 truncate font-semibold text-white" /></>}
        </p>
      )}
      <div className="wrapped-rise mt-8 rounded-2xl bg-white/12 p-4 backdrop-blur [animation-delay:800ms]">
        <p className="text-white/80">{t('You sent')}</p>
        <p className="font-display text-3xl font-bold"><CountUp value={sent.sats} /></p>
        <p className="text-sm text-white/75">{sent.zaps === 1 ? t('sats in 1 zap') : tf('sats in {n} zaps', { n: number.format(sent.zaps) })}</p>
      </div>
    </div>
  );
}

function FriendsSlide({ friends }: { friends: string[] }) {
  const [first, ...others] = friends;
  return (
    <div className="flex flex-col items-center text-center">
      <Eyebrow>{t('Your people')}</Eyebrow>
      <UserAvatar pubkey={first} className="wrapped-pop mt-6 size-32 text-4xl shadow-2xl ring-4 ring-white/80" />
      <AuthorName pubkey={first} className="wrapped-rise mt-4 max-w-full truncate font-display text-3xl font-bold [animation-delay:200ms]" />
      <p className="wrapped-rise text-white/80 [animation-delay:300ms]">{t('Your closest on Nostr')}</p>
      {others.length > 0 && (
        <ul className="mt-10 grid w-full grid-cols-4 gap-2">
          {others.map((pubkey, position) => (
            <li key={pubkey} className="wrapped-rise flex min-w-0 flex-col items-center gap-1.5" style={{ animationDelay: `${500 + position * 120}ms` }}>
              <UserAvatar pubkey={pubkey} className="size-14 ring-2 ring-white/70" />
              <AuthorName pubkey={pubkey} className="w-full truncate text-sm font-semibold" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EmojiSlide({ emoji, count }: { emoji: string; count: number }) {
  return (
    <div className="flex flex-col items-center text-center">
      <Eyebrow>{t('Your emoji')}</Eyebrow>
      <p className="wrapped-emoji mt-4 text-[9rem] leading-none" role="img" aria-label={emoji}>{emoji}</p>
      <p className="wrapped-rise mt-6 text-2xl font-bold [animation-delay:400ms]">
        {count === 1 ? t('Used once') : tf('Used {n} times', { n: new Intl.NumberFormat(locale()).format(count) })}
      </p>
    </div>
  );
}

function ShareSlide({ stats, pubkey, onReplay, onPost }: { stats: WrappedStats; pubkey: string; onReplay: () => void; onPost: (file: File) => void }) {
  const { toast } = useToast();
  // Fixed calls for at most five people, so their names and photos are known before drawing.
  const me = useAuthor(pubkey);
  const people = [useAuthor(stats.friends[0]), useAuthor(stats.friends[1]), useAuthor(stats.friends[2]), useAuthor(stats.friends[3]), useAuthor(stats.friends[4])];
  const ready = !me.isPending && people.every((person, position) => !stats.friends[position] || !person.isPending);
  const metadataKey = JSON.stringify([me.data?.metadata ?? null, ...people.map((person) => person.data?.metadata ?? null)]);
  const metadata = useMemo(() => JSON.parse(metadataKey) as (NostrMetadata | null)[], [metadataKey]);
  const [image, setImage] = useState<{ url: string; blob: Blob }>();
  const [failed, setFailed] = useState(false);
  const file = `nostr-buzz-wrapped-${stats.year}.png`;
  const alt = tf('My {year} on Nostr', { year: yearLabel(stats.year) });

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    let url: string | undefined;
    const person = (key: string, profile: NostrMetadata | null | undefined) =>
      ({ pubkey: key, name: displayName(key, profile ?? undefined), picture: sanitizeUrl(profile?.picture) });
    const [mine, ...theirs] = metadata;
    drawWrapped(stats, person(pubkey, mine), stats.friends.map((key, position) => person(key, theirs[position])), controller.signal).then((blob) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setImage({ url, blob });
    }, () => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [ready, stats, pubkey, metadata]);

  const picture = () => image && new File([image.blob], file, { type: 'image/png' });
  const share = async () => {
    const shared = picture();
    if (!image || !shared) return;
    try {
      if (navigator.canShare?.({ files: [shared] })) await navigator.share({ files: [shared], text: alt });
      else saveBlobUrl(image.url, file);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) toast({ title: t('Could not share'), variant: 'destructive' });
    }
  };

  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 text-center">
      <p className="wrapped-rise text-lg font-semibold text-white/85">{t('Your year, in one picture')}</p>
      <div className="wrapped-pop relative aspect-[4/5] w-full max-w-[19rem] overflow-hidden rounded-2xl bg-white/10 shadow-2xl ring-1 ring-white/15">
        {image ? <img src={image.url} alt={alt} className="size-full object-cover" draggable={false} />
          : failed ? <p className="grid size-full place-items-center p-6 text-white/80">{t('Could not make the picture.')}</p>
          : <span className="grid size-full place-items-center" role="status" aria-label={t('Making your picture')}><Loader2 className="size-8 motion-safe:animate-spin" /></span>}
      </div>
      <div className="flex w-full max-w-[19rem] gap-2">
        <Button type="button" className="h-12 flex-1 rounded-full bg-amber-400 font-bold text-stone-950 hover:bg-amber-300" disabled={!image} onClick={() => {
          const posted = picture();
          if (posted) onPost(posted);
        }}>
          <Feather />{t('Post')}
        </Button>
        <Button type="button" variant="secondary" className="h-12 flex-1 rounded-full font-bold" disabled={!image} onClick={() => void share()}>
          <Share2 />{t('Share')}
        </Button>
        <Button type="button" variant="secondary" className="size-12 shrink-0 rounded-full px-0" disabled={!image} onClick={() => image && saveBlobUrl(image.url, file)} aria-label={t('Save picture')} title={t('Save picture')}>
          <Download />
        </Button>
      </div>
      <button type="button" onClick={onReplay} className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-white/85 hover:text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
        <RotateCcw className="size-4" />{t('Watch again')}
      </button>
    </div>
  );
}
