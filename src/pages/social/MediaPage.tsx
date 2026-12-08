import { useSeoMeta } from '@unhead/react';
import {
  Check, ChevronDown, ChevronUp, Clapperboard, EyeOff, ImageOff, ImagePlus, Images, Loader2, MessageCircle, Play, Plus, RotateCcw, UsersRound, Volume2, VolumeX, X,
} from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Dialog as DialogPrimitive } from 'radix-ui';
import {
  type ComponentProps, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react';
import { Link } from 'react-router-dom';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogPortal, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { PageTabsList, PageTabsTrigger, Tabs, TabsContent } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type MediaScope, type MediaTab, useAddressableVideo, useMediaFeed, usePostMedia } from '@/hooks/useMediaFeed';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { t, tf } from '@/lib/i18n';
import { MAX_MEDIA_BYTES, safeMediaType } from '@/lib/media/blobs';
import { prepareUpload } from '@/lib/media/compress';
import { measureMediaFile, rememberMediaSize } from '@/lib/media/dimensions';
import { attachVideoSource } from '@/lib/media/hls';
import { readVideoFacts } from '@/lib/media/poster';
import {
  type MediaPost, mediaRoute, PICTURE, pictureTags, SHORT_VIDEO, type UploadedMedia, VIDEO, videoTags,
} from '@/lib/social/media';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';
import { PostPage } from './PostPage';

const MAX_PHOTOS = 10;
const HASH = /^[0-9a-f]{64}$/;

function formatDuration(seconds: number): string {
  const total = Math.max(1, Math.round(seconds));
  const pad = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}

/** What a post is called when read aloud: its title, else its words, else what it is. */
function describe(post: MediaPost): string {
  return post.title || post.items[0]?.alt || post.description.slice(0, 120) || (post.video ? t('Video') : t('Photo'));
}

function profilePath(pubkey: string): string {
  return '/' + nip19.npubEncode(pubkey);
}

function SensitiveMark() {
  return (
    <span className="absolute inset-0 grid place-items-center bg-black/30 p-2 text-center">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-black/70 px-2.5 py-1 text-xs font-semibold text-white">
        <EyeOff aria-hidden="true" className="size-3.5 shrink-0" />
        {t('Sensitive content')}
      </span>
    </span>
  );
}

function PhotoGlyph() {
  return (
    <span aria-hidden="true" className="grid size-full place-items-center bg-muted text-muted-foreground">
      <ImageOff className="size-6" />
    </span>
  );
}

function VideoGlyph() {
  return (
    <span aria-hidden="true" className="grid size-full place-items-center bg-linear-to-br from-stone-800 to-stone-950 text-white/40">
      <Clapperboard className="size-10" />
    </span>
  );
}

/** Photos (NIP-68) and videos (NIP-71) from people followed or everyone. */
export function MediaPage() {
  const { user } = useCurrentUser();
  const [tab, setTab] = useState<MediaTab>('photos');
  const [followsOnly, setFollowsOnly] = useState(false);
  const [posting, setPosting] = useState(false);
  const scope: MediaScope = user && followsOnly ? 'following' : 'everyone';
  const everyone = useCallback(() => setFollowsOnly(false), []);
  useSeoMeta({ title: t('Media · nostr.buzz'), description: t('Photos and videos on Nostr.') });

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value === 'videos' ? 'videos' : 'photos')} className="gap-0">
      <SocialHeader>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="font-display text-xl font-bold">{t('Media')}</h1>
          {user && (
            <div className="flex min-w-0 items-center gap-2">
              <button type="button" aria-pressed={followsOnly} onClick={() => setFollowsOnly(!followsOnly)}
                className={cn('inline-flex h-9 min-w-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors pointer-coarse:h-11',
                  followsOnly ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
                {followsOnly ? <Check aria-hidden="true" className="size-4 shrink-0" /> : <UsersRound aria-hidden="true" className="size-4 shrink-0" />}
                <span className="truncate">{t('People I follow')}</span>
              </button>
              <Button className="shrink-0 rounded-full" onClick={() => setPosting(true)}>
                <Plus aria-hidden="true" /><span className="max-sm:sr-only">{t('Post')}</span>
              </Button>
            </div>
          )}
        </div>
        <PageTabsList aria-label={t('Media')} className="px-4 sm:px-6">
          <PageTabsTrigger value="photos"><Images aria-hidden="true" className="size-4" />{t('Photos')}</PageTabsTrigger>
          <PageTabsTrigger value="videos"><Clapperboard aria-hidden="true" className="size-4" />{t('Videos')}</PageTabsTrigger>
        </PageTabsList>
      </SocialHeader>
      <TabsContent value="photos"><PhotoFeed scope={scope} onEveryone={everyone} /></TabsContent>
      <TabsContent value="videos"><VideoFeed scope={scope} onEveryone={everyone} /></TabsContent>
      {posting && <PostMediaDialog video={tab === 'videos'} onOpenChange={setPosting} />}
    </Tabs>
  );
}

interface FeedProps {
  scope: MediaScope;
  onEveryone: () => void;
}

/** Next page, asked for once at a time. */
function useMore(feed: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => Promise<unknown> }) {
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = feed;
  return useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
}

function MoreOnScroll({ hasMore, loading, onMore }: { hasMore: boolean; loading: boolean; onMore: () => void }) {
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasMore || loading || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) onMore();
    }, { rootMargin: '0px 0px 800px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, loading, onMore]);
  return (
    <div ref={sentinel} className="flex min-h-16 items-center justify-center py-4">
      {loading && <Loader2 role="status" aria-label={t('Loading')} className="size-5 text-muted-foreground motion-safe:animate-spin" />}
    </div>
  );
}

function EmptyMedia({ following, onEveryone, children }: { following: boolean; onEveryone: () => void; children: ReactNode }) {
  return (
    <FeedEmpty>
      <p>{following ? t('Nothing from people you follow yet.') : children}</p>
      {following && <Button variant="outline" className="mt-4 rounded-full" onClick={onEveryone}>{t('Show everyone')}</Button>}
    </FeedEmpty>
  );
}

function PhotoSkeleton() {
  return (
    <div aria-busy="true" aria-label={t('Loading')} className="grid grid-cols-3 gap-0.5 sm:gap-1">
      {Array.from({ length: 12 }, (_, index) => <Skeleton key={index} aria-hidden="true" className="aspect-square rounded-none" />)}
    </div>
  );
}

function VideoSkeleton() {
  return (
    <div aria-busy="true" aria-label={t('Loading')} className="grid grid-cols-2 gap-x-3 gap-y-5 p-4 sm:grid-cols-3 sm:px-6">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} aria-hidden="true">
          <Skeleton className="aspect-[3/4] rounded-xl" />
          <Skeleton className="mt-2 h-4 w-4/5" />
          <Skeleton className="mt-1.5 h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

function PhotoFeed({ scope, onEveryone }: FeedProps) {
  const feed = useMediaFeed('photos', scope);
  const more = useMore(feed);
  if (!feed.posts.length) {
    if (feed.isPending || feed.waitingForFollows || feed.isFetching) return <PhotoSkeleton />;
    if (feed.isError) return <FeedEmpty>{t("Couldn't load media.")}</FeedEmpty>;
    return <EmptyMedia following={scope === 'following'} onEveryone={onEveryone}>{t('No photos yet.')}</EmptyMedia>;
  }
  return (
    <>
      <ul aria-label={t('Photos')} className="grid grid-cols-3 gap-0.5 sm:gap-1">
        {feed.posts.map((post) => <PhotoTile key={post.event.id} post={post} relays={feed.relays} />)}
      </ul>
      <MoreOnScroll hasMore={feed.hasNextPage} loading={feed.isFetchingNextPage} onMore={more} />
    </>
  );
}

function PhotoTile({ post, relays }: { post: MediaPost; relays: string[] }) {
  const hidden = post.warning !== undefined;
  return (
    <li className="min-w-0">
      <Link to={mediaRoute(post, relays)} aria-label={describe(post)}
        className="group relative block aspect-square overflow-hidden bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        {/* A tile is a link: a picture that can't load shows a mark, not a retry button. */}
        <BlobImage src={post.items[0].url} fallback={<PhotoGlyph />} className={cn('size-full', hidden ? 'scale-110 blur-xl' : 'motion-safe:transition-transform motion-safe:group-hover:scale-105')} />
        {post.items.length > 1 && <Images aria-hidden="true" className="absolute end-2 top-2 size-5 text-white drop-shadow-[0_1px_2px_rgb(0_0_0/0.6)]" />}
        {hidden && <SensitiveMark />}
      </Link>
    </li>
  );
}

function VideoFeed({ scope, onEveryone }: FeedProps) {
  const feed = useMediaFeed('videos', scope);
  const more = useMore(feed);
  const [open, setOpen] = useState<number>();
  const close = useCallback(() => setOpen(undefined), []);
  if (!feed.posts.length) {
    if (feed.isPending || feed.waitingForFollows || feed.isFetching) return <VideoSkeleton />;
    if (feed.isError) return <FeedEmpty>{t("Couldn't load media.")}</FeedEmpty>;
    return <EmptyMedia following={scope === 'following'} onEveryone={onEveryone}>{t('No videos yet.')}</EmptyMedia>;
  }
  return (
    <>
      <ul aria-label={t('Videos')} className="grid grid-cols-2 gap-x-3 gap-y-5 p-4 sm:grid-cols-3 sm:px-6">
        {feed.posts.map((post, index) => <VideoTile key={post.event.id} post={post} onOpen={() => setOpen(index)} />)}
      </ul>
      <MoreOnScroll hasMore={feed.hasNextPage} loading={feed.isFetchingNextPage} onMore={more} />
      {open !== undefined && (
        <Dialog open onOpenChange={(value) => { if (!value) close(); }}>
          <DialogPortal>
            <VideoViewer posts={feed.posts} start={open} relays={feed.relays} onClose={close} onMore={more} />
          </DialogPortal>
        </Dialog>
      )}
    </>
  );
}

function VideoTile({ post, onOpen }: { post: MediaPost; onOpen: () => void }) {
  const item = post.items[0];
  const hidden = post.warning !== undefined;
  return (
    <li className="min-w-0">
      <button type="button" onClick={onOpen}
        className="group block w-full rounded-xl text-start focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
        <span className="relative block aspect-[3/4] overflow-hidden rounded-xl bg-stone-900">
          {item.poster ? (
            <BlobImage src={item.poster} fallback={<VideoGlyph />}
              className={cn('size-full', hidden ? 'scale-110 blur-xl' : 'motion-safe:transition-transform motion-safe:group-hover:scale-[1.03]')} />
          ) : <VideoGlyph />}
          {hidden ? <SensitiveMark /> : (
            <span aria-hidden="true" className="absolute inset-0 grid place-items-center">
              <span className="grid size-12 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm motion-safe:transition-transform motion-safe:group-hover:scale-110">
                <Play className="size-5 translate-x-px fill-current" />
              </span>
            </span>
          )}
          {item.duration !== undefined && (
            <span dir="ltr" className="absolute end-2 bottom-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-semibold text-white tabular-nums">
              {formatDuration(item.duration)}
            </span>
          )}
        </span>
        <span dir="auto" className="mt-2 line-clamp-2 text-sm font-semibold group-hover:underline">{post.title || post.description || t('Video')}</span>
        <AuthorName pubkey={post.event.pubkey} className="mt-0.5 block truncate text-sm text-muted-foreground" />
      </button>
    </li>
  );
}

/* ---------- full-screen viewer ---------- */

function ViewerButton({ label, className, children, ...props }: ComponentProps<'button'> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label}
      className={cn('pointer-events-auto grid size-11 place-items-center rounded-full bg-black/50 text-white backdrop-blur-sm hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-40 [&_svg]:size-5', className)}
      {...props}>
      {children}
    </button>
  );
}

const smooth = (): ScrollBehavior => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

/** Videos one at a time, full screen: swipe or use the arrow keys; the one on screen plays. */
function VideoViewer({ posts, start, relays, onClose, onMore }: {
  posts: MediaPost[];
  start: number;
  relays: string[];
  onClose: () => void;
  onMore: () => void;
}) {
  // New pages join at the end; a refresh never moves the videos under the viewer.
  const [list, setList] = useState(posts);
  const [seen, setSeen] = useState(posts);
  if (posts !== seen) {
    setSeen(posts);
    const known = new Set(list.map((post) => post.event.id));
    const added = posts.filter((post) => !known.has(post.event.id));
    if (added.length) setList([...list, ...added]);
  }
  const [active, setActive] = useState(start);
  const [muted, setMuted] = useState(true);
  const content = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const slide = scroller.current?.children[start];
    if (slide instanceof HTMLElement) scroller.current?.scrollTo({ top: slide.offsetTop });
  }, [start]);

  useEffect(() => {
    const root = scroller.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const index = Number(entry.target.getAttribute('data-index'));
        if (entry.isIntersecting && Number.isInteger(index)) setActive(index);
      }
    }, { root, threshold: 0.6 });
    for (const slide of root.children) observer.observe(slide);
    return () => observer.disconnect();
  }, [list.length]);

  useEffect(() => {
    if (active >= list.length - 3) onMore();
  }, [active, list.length, onMore]);

  // Going back in the browser leaves the page: the viewer goes with it.
  useEffect(() => {
    window.addEventListener('popstate', onClose);
    return () => window.removeEventListener('popstate', onClose);
  }, [onClose]);

  const go = (step: number) => {
    const root = scroller.current;
    const slide = root?.children[Math.min(list.length - 1, Math.max(0, active + step))];
    if (root && slide instanceof HTMLElement) root.scrollTo({ top: slide.offsetTop, behavior: smooth() });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === 'j') {
      event.preventDefault();
      go(1);
    } else if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'k') {
      event.preventDefault();
      go(-1);
    } else if (event.key === 'm') {
      setMuted(!muted);
    }
  };

  return (
    <DialogPrimitive.Content ref={content} aria-describedby={undefined} onKeyDown={onKeyDown}
      // The viewer itself takes focus, so the arrow keys work at once and no button is ringed.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        content.current?.focus();
      }}
      className="fixed inset-0 z-50 bg-black text-white outline-none">
      <DialogPrimitive.Title className="sr-only">{t('Videos')}</DialogPrimitive.Title>
      <div ref={scroller} className="h-dvh snap-y snap-mandatory overflow-y-auto overscroll-contain [scrollbar-width:none]">
        {list.map((post, index) => (
          <VideoSlide key={post.event.id} post={post} index={index} active={index === active} near={Math.abs(index - active) <= 1}
            muted={muted} relays={relays} onLeave={onClose} />
        ))}
      </div>
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <DialogPrimitive.Close asChild>
          <ViewerButton label={t('Close')}><X aria-hidden="true" /></ViewerButton>
        </DialogPrimitive.Close>
        <ViewerButton label={muted ? t('Unmute') : t('Mute')} aria-pressed={!muted} onClick={() => setMuted(!muted)}>
          {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
        </ViewerButton>
      </div>
      <div className="pointer-events-none absolute end-3 top-1/2 hidden -translate-y-1/2 flex-col gap-2 sm:flex">
        <ViewerButton label={t('Previous')} disabled={active === 0} onClick={() => go(-1)}><ChevronUp aria-hidden="true" /></ViewerButton>
        <ViewerButton label={t('Next')} disabled={active >= list.length - 1} onClick={() => go(1)}><ChevronDown aria-hidden="true" /></ViewerButton>
      </div>
    </DialogPrimitive.Content>
  );
}

function VideoSlide({ post, index, active, near, muted, relays, onLeave }: {
  post: MediaPost;
  index: number;
  active: boolean;
  /** On screen or next to it: only these load. */
  near: boolean;
  muted: boolean;
  relays: string[];
  onLeave: () => void;
}) {
  const item = post.items[0];
  const video = useRef<HTMLVideoElement>(null);
  const [shown, setShown] = useState(post.warning === undefined);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);
  const live = near && shown;
  const focusable = active ? 0 : -1;

  useEffect(() => {
    const element = video.current;
    if (!element || !live) return;
    return attachVideoSource(element, item.url, { onFatal: () => setFailed(true) });
  }, [live, item.url, attempt]);

  useEffect(() => {
    if (video.current) video.current.muted = muted;
  }, [muted, live]);

  useEffect(() => {
    const element = video.current;
    if (!element || !live) return;
    if (active) void element.play().catch(() => undefined);
    else element.pause();
  }, [active, live, attempt]);

  const toggle = () => {
    const element = video.current;
    if (!element) return;
    if (element.paused) void element.play().catch(() => undefined);
    else element.pause();
  };

  return (
    <section data-index={index} aria-label={describe(post)} className="relative h-dvh snap-start snap-always overflow-hidden">
      {live ? (
        <video ref={video} loop playsInline autoPlay={active} muted={muted} preload={active ? 'auto' : 'metadata'} poster={item.poster}
          onLoadStart={() => setReady(false)} onLoadedData={() => setReady(true)}
          onPlay={() => setPaused(false)} onPause={() => setPaused(true)} onError={() => setFailed(true)}
          className="absolute inset-0 size-full object-contain" />
      ) : item.poster && (near || !shown) ? (
        <BlobImage src={item.poster} fallback={<span />} className={cn('absolute inset-0 size-full', !shown && 'scale-110 blur-2xl')} imgClassName="size-full object-contain" />
      ) : null}

      {live && !failed && (
        <button type="button" tabIndex={focusable} onClick={toggle} aria-label={paused ? t('Play') : t('Pause')}
          className="absolute inset-0 grid place-items-center focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white">
          {active && paused && (
            <span aria-hidden="true" className="grid size-16 place-items-center rounded-full bg-black/50 backdrop-blur-sm">
              <Play className="size-8 translate-x-0.5 fill-current" />
            </span>
          )}
          {active && !paused && !ready && <Loader2 aria-hidden="true" className="size-8 text-white/80 motion-safe:animate-spin" />}
        </button>
      )}

      {!shown && (
        <div className="absolute inset-0 grid place-items-center bg-black/60 p-6 text-center">
          <div className="max-w-xs">
            <EyeOff aria-hidden="true" className="mx-auto size-8" />
            <p dir="auto" className="mt-2 font-semibold">{post.warning || t('Sensitive content')}</p>
            <Button variant="secondary" size="sm" tabIndex={focusable} className="mt-3 rounded-full" onClick={() => setShown(true)}>{t('Show')}</Button>
          </div>
        </div>
      )}

      {failed && (
        <div role="alert" className="absolute inset-0 grid place-items-center bg-black/80 p-6 text-center">
          <div>
            <p>{t("Can't play this video.")}</p>
            <Button variant="secondary" size="sm" tabIndex={focusable} className="mt-3 rounded-full" onClick={() => {
              setFailed(false);
              setAttempt((count) => count + 1);
            }}><RotateCcw aria-hidden="true" /> {t('Try again')}</Button>
          </div>
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 via-black/40 to-transparent px-4 pt-20 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6">
        <div className="mx-auto flex max-w-2xl flex-col items-start">
          <Link to={profilePath(post.event.pubkey)} tabIndex={focusable} onClick={onLeave}
            className="pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            <UserAvatar pubkey={post.event.pubkey} className="size-9 shrink-0" />
            <AuthorName pubkey={post.event.pubkey} className="truncate" />
          </Link>
          {post.title && <p dir="auto" className="mt-2 line-clamp-2 text-lg font-semibold">{post.title}</p>}
          {post.description && post.description !== post.title && <p dir="auto" className="mt-1 line-clamp-2 text-sm text-white/85">{post.description}</p>}
          <Link to={mediaRoute(post, relays)} tabIndex={focusable} onClick={onLeave}
            className="pointer-events-auto mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-2 text-sm font-semibold backdrop-blur-sm hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            <MessageCircle aria-hidden="true" className="size-4" />
            {t('Open post')}
          </Link>
        </div>
      </div>
    </section>
  );
}

/* ---------- posting ---------- */

interface Pick {
  id: string;
  /** A blob: address of the chosen file, shown until the dialog closes. */
  preview: string;
  /** How far a video's compression is, 0 to 1. */
  progress?: number;
  uploaded?: UploadedMedia;
}

/** Where the upload server put a file, its type and hash. */
function placed(tags: string[][], file: File, kind: 'image' | 'video'): UploadedMedia {
  const url = sanitizeUrl(tags.find(([name]) => name === 'url')?.[1]);
  if (!url) throw new Error(t('The upload server returned an invalid media link.'));
  const mime = safeMediaType(file.type, kind);
  if (mime === 'application/octet-stream') throw new Error(t('Choose a photo or a supported video file'));
  const hash = tags.find(([name]) => name === 'x')?.[1];
  return { url, mime, hash: hash && HASH.test(hash) ? hash : undefined };
}

function PostMediaDialog({ video, onOpenChange }: { video: boolean; onOpenChange: (open: boolean) => void }) {
  const { settings } = useChatSettings();
  const upload = useUploadFile();
  const publish = usePostMedia();
  const { toast } = useToast();
  const [picks, setPicks] = useState<Pick[]>([]);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [sensitive, setSensitive] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const jobs = useRef(new Map<string, AbortController>());
  const previews = useRef(new Set<string>());
  const ids = { title: useId(), caption: useId(), sensitive: useId() };

  // Closing stops any compression and frees the previews.
  useEffect(() => {
    const running = jobs.current;
    const urls = previews.current;
    return () => {
      for (const job of running.values()) job.abort();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const remove = (id: string) => {
    jobs.current.get(id)?.abort();
    const pick = picks.find((item) => item.id === id);
    if (pick) {
      URL.revokeObjectURL(pick.preview);
      previews.current.delete(pick.preview);
    }
    setPicks((current) => current.filter((item) => item.id !== id));
  };

  const sendPhoto = async (file: File, signal: AbortSignal): Promise<UploadedMedia> => {
    const ready = await prepareUpload(file, { signal });
    signal.throwIfAborted();
    const [tags, size] = await Promise.all([upload.mutateAsync(ready), measureMediaFile(ready)]);
    const result = placed(tags, ready, 'image');
    if (size) rememberMediaSize(result.url, size);
    return { ...result, size };
  };

  const sendVideo = async (file: File, signal: AbortSignal, onProgress: (fraction: number) => void): Promise<UploadedMedia> => {
    const ready = await prepareUpload(file, { videos: settings.compressVideos, signal, onProgress });
    signal.throwIfAborted();
    const facts = await readVideoFacts(ready);
    signal.throwIfAborted();
    // The cover is a nicety: the video posts without it.
    const cover = facts.poster
      ? upload.mutateAsync(facts.poster).then((tags) => sanitizeUrl(tags.find(([name]) => name === 'url')?.[1]), () => undefined)
      : Promise.resolve(undefined);
    const [tags, poster] = await Promise.all([upload.mutateAsync(ready), cover]);
    const result = placed(tags, ready, 'video');
    if (facts.size) rememberMediaSize(result.url, facts.size);
    return { ...result, size: facts.size, duration: facts.duration, poster };
  };

  const addFiles = async (files: File[]) => {
    if (busy || !files.length) return;
    const fitting = files.filter((file) => video ? safeMediaType(file.type, 'video') !== 'application/octet-stream' : file.type.startsWith('image/'));
    if (fitting.length < files.length) toast({ title: t('Choose a photo or a supported video file') });
    const small = fitting.filter((file) => file.size <= MAX_MEDIA_BYTES[video ? 'video' : 'image']);
    if (small.length < fitting.length) toast({ title: t('Attachment too large'), description: t('Choose photos up to 30 MB and videos up to 250 MB.') });
    const room = video ? (picks.length ? 0 : 1) : MAX_PHOTOS - picks.length;
    if (!video && small.length > room) toast({ title: tf('Up to {n} photos.', { n: MAX_PHOTOS }) });
    const batch = small.slice(0, room).map((file) => ({ id: crypto.randomUUID(), file, preview: URL.createObjectURL(file) }));
    if (!batch.length) return;
    for (const { preview } of batch) previews.current.add(preview);
    setPicks((current) => [...current, ...batch.map(({ id, preview }) => ({ id, preview }))]);
    setBusy(true);
    try {
      for (const { id, file } of batch) {
        const job = new AbortController();
        jobs.current.set(id, job);
        let shown = -1;
        try {
          const result = video
            ? await sendVideo(file, job.signal, (fraction) => {
              const percent = Math.floor(fraction * 100);
              if (percent === shown) return;
              shown = percent;
              setPicks((current) => current.map((item) => item.id === id ? { ...item, progress: fraction } : item));
            })
            : await sendPhoto(file, job.signal);
          if (job.signal.aborted) continue;
          setPicks((current) => current.map((item) => item.id === id ? { ...item, progress: undefined, uploaded: result } : item));
        } catch (error) {
          if (job.signal.aborted) continue;
          setPicks((current) => current.filter((item) => item.id !== id));
          toast({ title: t('Upload failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
        } finally {
          jobs.current.delete(id);
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const done = picks.flatMap((pick) => pick.uploaded ?? []);
  const ready = picks.length > 0 && done.length === picks.length && !busy && (!video || !!title.trim());

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const first = done[0];
    if (!ready || !first || publish.isPending) return;
    const name = title.trim();
    const kind = video ? (first.size && first.size.height > first.size.width ? SHORT_VIDEO : VIDEO) : PICTURE;
    const tags = video ? videoTags(first, name, Math.floor(Date.now() / 1000)) : pictureTags(done, name);
    if (sensitive) tags.push(['content-warning', '']);
    publish.mutate({ kind, content: caption.trim(), tags }, {
      onSuccess: () => {
        toast({ title: t('Posted') });
        onOpenChange(false);
      },
      onError: (error) => toast({ title: t('Could not post'), description: error.message, variant: 'destructive' }),
    });
  };

  const choose = () => input.current?.click();
  const drop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    void addFiles([...event.dataTransfer.files]);
  };
  const zone = (
    <button type="button" onClick={choose} disabled={busy} onDragOver={(event) => event.preventDefault()} onDrop={drop}
      className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed text-muted-foreground hover:border-primary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 motion-safe:transition-colors">
      {video ? <Clapperboard aria-hidden="true" className="size-8" /> : <ImagePlus aria-hidden="true" className="size-8" />}
      <span className="font-medium">{video ? t('Choose a video') : t('Choose photos')}</span>
    </button>
  );
  const clip = picks[0];

  return (
    <Dialog open onOpenChange={(open) => { if (!publish.isPending) onOpenChange(open); }}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{video ? t('Post a video') : t('Post photos')}</DialogTitle>
            <DialogDescription>{video ? t('Vertical videos post as shorts.') : tf('Up to {n} photos.', { n: MAX_PHOTOS })}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <input ref={input} type="file" hidden multiple={!video} accept={video ? 'video/*' : 'image/*'} onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = '';
              void addFiles(files);
            }} />
            {video ? (clip ? (
              <div className="relative overflow-hidden rounded-xl bg-black">
                <video src={clip.preview} muted playsInline preload="metadata" aria-label={t('Video')} className="max-h-64 w-full object-contain" />
                {!clip.uploaded && (
                  <div role="status" className="absolute inset-x-0 bottom-0 space-y-2 bg-black/75 p-3 text-sm text-white">
                    <p className="flex items-center gap-2">
                      <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />
                      {clip.progress !== undefined && clip.progress < 1 ? tf('Compressing {n}%', { n: Math.round(clip.progress * 100) }) : t('Uploading')}
                    </p>
                    {clip.progress !== undefined && clip.progress < 1 && <Progress value={clip.progress * 100} className="h-1.5 bg-white/20" />}
                  </div>
                )}
                <button type="button" onClick={() => remove(clip.id)} aria-label={t('Remove')}
                  className="absolute end-2 top-2 grid size-8 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-white">
                  <X aria-hidden="true" className="size-4" />
                </button>
              </div>
            ) : zone) : picks.length ? (
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {picks.map((pick) => (
                  <li key={pick.id} className="relative aspect-square overflow-hidden rounded-lg bg-muted">
                    <img src={pick.preview} alt="" className="size-full object-cover" />
                    {!pick.uploaded && (
                      <span className="absolute inset-0 grid place-items-center bg-black/40">
                        <Loader2 role="status" aria-label={t('Uploading')} className="size-5 text-white motion-safe:animate-spin" />
                      </span>
                    )}
                    <button type="button" onClick={() => remove(pick.id)} aria-label={t('Remove')}
                      className="absolute end-1 top-1 grid size-7 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-white">
                      <X aria-hidden="true" className="size-4" />
                    </button>
                  </li>
                ))}
                {picks.length < MAX_PHOTOS && (
                  <li>
                    <button type="button" onClick={choose} disabled={busy} onDragOver={(event) => event.preventDefault()} onDrop={drop} aria-label={t('Add photos')}
                      className="grid aspect-square w-full place-items-center rounded-lg border-2 border-dashed text-muted-foreground hover:border-primary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50">
                      <ImagePlus aria-hidden="true" className="size-6" />
                    </button>
                  </li>
                )}
              </ul>
            ) : zone}
            <div className="space-y-2">
              <Label htmlFor={ids.title}>
                {t('Title')}{!video && <span className="font-normal text-muted-foreground"> {t('(optional)')}</span>}
              </Label>
              <Input id={ids.title} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required={video} dir="auto" />
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.caption}>{video ? t('About') : t('Caption')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Textarea id={ids.caption} value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={2000} rows={3} dir="auto" />
            </div>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={ids.sensitive}>{t('Sensitive content')}</Label>
              <Switch id={ids.sensitive} checked={sensitive} onCheckedChange={setSensitive} />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={publish.isPending} onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!ready || publish.isPending}>
              {publish.isPending && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
              {t('Post')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- an addressable video's own page ---------- */

/** A video published as an addressable event (kind 34235 or 34236): its newest version, by its author. */
export function AddressableVideoPage({ kind, pubkey, identifier, relays }: { kind: number; pubkey: string; identifier: string; relays?: string[] }) {
  const video = useAddressableVideo(kind, pubkey, identifier, relays);
  if (video.isPending) return <p role="status" className="p-4">{t('Loading')}</p>;
  if (!video.data) return <FeedEmpty>{t('Video unavailable.')}</FeedEmpty>;
  return <PostPage id={video.data.id} relays={relays} />;
}
