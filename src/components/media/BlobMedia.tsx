import { Download, Eye, FileArchive, FileText, ImageOff, Loader2, Maximize2, Play, RotateCcw } from 'lucide-react';
import { type CSSProperties, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from 'react';

import { AudioPlayer } from '@/components/media/AudioPlayer';
import { Button } from '@/components/ui/button';
import { AvatarImage } from '@/components/ui/avatar';
import { useBlobUrl, useNearViewport, usePictureKind } from '@/hooks/useBlobUrl';
import { drawBlurhash, knownBlurhash } from '@/lib/media/blurhash';
import { type BlobKind, fileNameFor, peekBlobUrl, saveBlobUrl } from '@/lib/media/blobs';
import { useMediaSize } from '@/hooks/useMediaSize';
import { fittedMediaStyle, frameRatio, type MediaSize } from '@/lib/media/dimensions';
import { formatBytes } from '@/lib/format';
import { pauseOffscreen } from '@/lib/media/offscreen';
import { viewable } from '@/lib/media/verifiedFile';
import type { Waveform } from '@/lib/media/waveform';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
import { lazy } from '@/lib/lazy';

const FileViewer = lazy(() => import('@/components/media/FileViewer'));

/** A round progress indicator: a spinner until the size is known, then a filling ring with %. */
export function ProgressRing({ progress, className }: { progress?: number; className?: string }) {
  const radius = 19;
  const circumference = 2 * Math.PI * radius;
  return (
    <span
      role="progressbar"
      aria-label={t('Loading')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress === undefined ? undefined : Math.round(progress * 100)}
      className={cn('relative flex size-14 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm', className)}
    >
      {progress === undefined ? (
        <Loader2 className="size-6 animate-spin" />
      ) : (
        <>
          <svg viewBox="0 0 44 44" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
            <circle cx="22" cy="22" r={radius} fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
            <circle
              cx="22"
              cy="22"
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - progress)}
              className="transition-[stroke-dashoffset] duration-200"
            />
          </svg>
          <span className="text-[11px] font-semibold tabular-nums">{Math.round(progress * 100)}%</span>
        </>
      )}
    </span>
  );
}

export type PictureVariant = 'photo' | 'avatar' | 'original';
const VARIANT_KINDS: Record<PictureVariant, BlobKind> = { photo: 'photo', avatar: 'avatar', original: 'image' };

/** How long a picture takes to appear over its blurred preview. */
const FADE_MS = 300;

/**
 * A soft version of a picture that is still on its way: drawn from the letters its post carries
 * (blurhash), else a tiny copy from our server.
 */
function BlurredPreview({ src, near }: { src: string; near: boolean }) {
  const hash = knownBlurhash(src);
  const tiny = useBlobUrl(src, 'tiny', near && !hash);
  const [shown, setShown] = useState(false);
  const draw = useCallback((canvas: HTMLCanvasElement | null) => {
    if (canvas && hash) drawBlurhash(canvas, hash);
  }, [hash]);
  if (hash) return <canvas ref={draw} aria-hidden="true" className="absolute inset-0 size-full" />;
  return tiny.src ? (
    <img src={tiny.src} alt="" draggable={false} onLoad={() => setShown(true)}
      className={cn('absolute inset-0 size-full scale-110 object-cover blur-lg', shown ? 'motion-safe:animate-in motion-safe:fade-in-0' : 'opacity-0')} />
  ) : null;
}

/**
 * A picture shown from memory (blob:), downloaded when it comes near the screen. The original
 * address never reaches the page. Until then a photo shows blurred.
 */
export function BlobImage({
  src,
  alt = '',
  className,
  imgClassName = 'size-full object-cover',
  lazy = true,
  onLoad,
  fallback,
  variant = 'photo',
}: {
  src: string;
  alt?: string;
  className?: string;
  imgClassName?: string;
  lazy?: boolean;
  onLoad?: (image: HTMLImageElement) => void;
  /** Shown instead of the retry tile when the picture can't load. */
  fallback?: ReactNode;
  /** Made smaller by our server (a photo, or a square for small round pictures), or the original. */
  variant?: PictureVariant;
}) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNearViewport(box);
  const kind = usePictureKind(VARIANT_KINDS[variant]);
  // A picture already in memory (shown before, e.g. back on the feed) appears at once.
  const [cached] = useState(() => !!peekBlobUrl(src, kind));
  const media = useBlobUrl(src, kind, !lazy || near || cached);
  /** The blob: address that finished decoding, or failed to. */
  const [decoded, setDecoded] = useState<string>();
  const [broken, setBroken] = useState<string>();
  const ready = !!media.src && (cached || decoded === media.src);
  const failed = !!media.error || (!!media.src && broken === media.src);
  // The preview stays under the picture until that has faded in, so nothing shows through.
  const [faded, setFaded] = useState<string>();
  const covered = ready && (cached || faded === media.src);
  useEffect(() => {
    if (!ready || covered) return;
    const timer = setTimeout(() => setFaded(media.src), FADE_MS);
    return () => clearTimeout(timer);
  }, [ready, covered, media.src]);

  return (
    <div ref={box} className={cn('relative overflow-hidden', className)}>
      {failed ? (
        (fallback ?? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setBroken(undefined);
              media.retry();
            }}
            className="flex size-full min-h-24 flex-col items-center justify-center gap-1 bg-muted text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <ImageOff className="size-5" />
            {t('Tap to retry')}
          </button>
        ))
      ) : (
        <>
          {/* The placeholder keeps the room until the picture is decoded, so nothing collapses or jumps. */}
          {!covered && (
            <div className={cn('overflow-hidden bg-muted', ready ? 'absolute inset-0' : 'relative size-full min-h-24')} aria-hidden="true">
              {!ready && <div className="absolute inset-0 animate-pulse bg-foreground/5 motion-reduce:animate-none" />}
              {kind === 'photo' && <BlurredPreview src={src} near={!lazy || near} />}
            </div>
          )}
          {media.src && (
            <img
              src={media.src}
              alt={alt}
              draggable={false}
              decoding="async"
              onLoad={(event) => {
                setDecoded(event.currentTarget.getAttribute('src') ?? undefined);
                onLoad?.(event.currentTarget);
              }}
              onError={(event) => setBroken(event.currentTarget.getAttribute('src') ?? undefined)}
              className={cn(
                imgClassName,
                !ready ? 'absolute inset-0 opacity-0' : !covered && 'relative',
                ready && !cached && 'animate-in fade-in-0 duration-300 motion-reduce:animate-none',
              )}
            />
          )}
        </>
      )}
    </div>
  );
}

/**
 * A picture in a box of a fixed shape (`ratio`, width over height), so nothing around it moves
 * when it arrives. The picture is fitted inside the box, whole (contain), whole but never
 * enlarged (scale-down), or filling it (cover).
 */
export function FramedImage({
  src,
  alt,
  ratio,
  fit = 'contain',
  lazy,
  onSize,
  className,
  imgClassName,
  style,
}: {
  src: string;
  alt?: string;
  ratio: number;
  fit?: 'contain' | 'scale-down' | 'cover';
  lazy?: boolean;
  onSize?: (size: MediaSize) => void;
  className?: string;
  imgClassName?: string;
  style?: CSSProperties;
}) {
  return (
    <div className={cn('relative w-full', className)} style={{ aspectRatio: ratio, ...style }}>
      <BlobImage
        src={src}
        alt={alt}
        lazy={lazy}
        className="absolute inset-0"
        imgClassName={cn('size-full', fit === 'cover' ? 'object-cover' : fit === 'scale-down' ? 'object-scale-down' : 'object-contain', imgClassName)}
        onLoad={(image) => {
          if (image.naturalWidth > 0 && image.naturalHeight > 0) onSize?.({ width: image.naturalWidth, height: image.naturalHeight });
        }}
      />
    </div>
  );
}

/** An avatar picture from memory (blob:); the avatar's fallback shows until it loads. */
export function BlobAvatarImage({ src, alt = '', className }: { src?: string; alt?: string; className?: string }) {
  const media = useBlobUrl(sanitizeUrl(src), 'avatar');
  return media.src ? <AvatarImage src={media.src} alt={alt} className={className} /> : null;
}

/**
 * A video in a post or message: its cover with a play button. Nothing of the video is downloaded
 * until it is tapped; then it comes into memory (with progress) and plays with sound and
 * controls. The box keeps the video's shape (its `dim`, else the cover's, else 16:9), so
 * starting playback doesn't move the page.
 */
export function BlobVideo({ src, poster, size: given, fullMedia, fill, lazy, onExpand, className }: {
  src: string;
  poster?: string;
  /** Load the cover only when near the screen (default), or at once. */
  lazy?: boolean;
  size?: MediaSize;
  fullMedia?: boolean;
  /** Fill the parent (a slide) instead of taking the video's own shape; the video covers it. */
  fill?: boolean;
  onExpand?: () => void;
  className?: string;
}) {
  /** The user tapped it: download and play. */
  const [started, setStarted] = useState(false);
  const media = useBlobUrl(src, 'video', started);
  const { size, learn, box } = useMediaSize(src, given, !fill);
  const ratio = frameRatio(size, 16 / 9, fullMedia || fill ? 0.5 : 0.75, fullMedia || fill ? 2.4 : 1.9);
  const style = fill ? undefined : fullMedia ? fittedMediaStyle(ratio) : { aspectRatio: ratio };
  const filled = fill && 'absolute inset-0 size-full rounded-none';

  if (media.src) {
    return (
      <div ref={box} className={cn('group relative overflow-hidden rounded-xl bg-black', filled, className)} style={style}>
        <video
          ref={pauseOffscreen}
          src={media.src}
          controls
          autoPlay
          playsInline
          onLoadedMetadata={(event) => {
            const video = event.currentTarget;
            if (video.videoWidth > 0 && video.videoHeight > 0) learn({ width: video.videoWidth, height: video.videoHeight });
          }}
          className="absolute inset-0 size-full animate-in object-contain fade-in-0 motion-reduce:animate-none"
        />
        {onExpand && (
          <button
            type="button"
            aria-label={t('Full screen')}
            onClick={onExpand}
            className="absolute top-2 end-2 flex size-9 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none pointer-coarse:size-11 pointer-coarse:opacity-100"
          >
            <Maximize2 className="size-4" />
          </button>
        )}
      </div>
    );
  }

  return (
    <button
      ref={box}
      type="button"
      onClick={() => {
        if (started || media.error) media.retry();
        setStarted(true);
      }}
      aria-label={media.error ? t('Video did not load. Try again') : t('Play video')}
      style={style}
      className={cn(
        'relative flex w-full items-center justify-center overflow-hidden rounded-xl bg-stone-900 text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        fill && 'focus-visible:ring-inset',
        filled,
        className,
      )}
    >
      {poster && (
        <FramedImage
          src={poster}
          ratio={ratio}
          fit={fullMedia || fill ? 'contain' : 'cover'}
          lazy={lazy}
          onSize={learn}
          className="absolute inset-0 size-full"
          imgClassName={fullMedia || fill ? undefined : 'opacity-80'}
        />
      )}
      <span className="absolute inset-0 grid place-items-center">
        {started && !media.error ? (
          <ProgressRing progress={media.progress} />
        ) : (
          <span className="flex size-14 items-center justify-center rounded-full bg-black/55 shadow-lg backdrop-blur-sm transition-transform hover:scale-105 motion-reduce:transition-none">
            {media.error ? <RotateCcw className="size-6" /> : <Play className="ms-0.5 size-6 fill-white" />}
          </span>
        )}
      </span>
      {media.error && <span className="absolute inset-x-0 bottom-2 px-3 text-center text-xs text-white/85">{media.error}</span>}
    </button>
  );
}

/** Audio in a post or chat link: the player downloads it into memory on the first play. */
export function BlobAudio({ src, framed = true, waveform }: { src: string; framed?: boolean; waveform?: Waveform }) {
  const [started, setStarted] = useState(false);
  const media = useBlobUrl(src, 'audio', started);
  return (
    <AudioPlayer
      src={media.src}
      loading={started && !media.src && !media.error}
      loadProgress={media.progress}
      error={media.error}
      onRequestLoad={() => (started ? media.retry() : setStarted(true))}
      name={fileNameFor(src)}
      seed={src}
      waveform={waveform}
      className={framed ? 'rounded-2xl border bg-muted/40 p-2.5' : 'py-0.5'}
    />
  );
}

const ARCHIVE = /\.(?:zip|rar|7z|gz|tar)$/i;

/** The downloaded file has the sha256 its post gives. */
async function matchesHash(blobUrl: string, hash: string): Promise<boolean> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', await (await fetch(blobUrl)).arrayBuffer());
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') === hash;
  } catch {
    return false;
  }
}

/** A file link in a post: downloads into memory (with progress) and saves under its own name. */
export function RemoteFileCard({ src, framed = true, file }: {
  src: string;
  framed?: boolean;
  /** What its post says about it: a name, a size in bytes, and a sha256 the download must match. */
  file?: { name?: string; size?: number; hash?: string; mime?: string };
}) {
  const name = file?.name ?? fileNameFor(src);
  const hash = file?.hash;
  const [changed, setChanged] = useState(false);
  const [started, setStarted] = useState(false);
  const media = useBlobUrl(src, 'file', started);
  const saved = useRef(false);
  const [viewing, setViewing] = useState(false);
  const type = viewable(name, file?.mime);

  const url = media.src;
  // Save as soon as the download finishes (once), if it is the file the post names.
  useEffect(() => {
    if (!started || !url || saved.current) return;
    if (!hash) {
      saved.current = true;
      saveBlobUrl(url, name);
      return;
    }
    let stopped = false;
    void matchesHash(url, hash).then(same => {
      if (stopped || saved.current) return;
      if (!same) return setChanged(true);
      saved.current = true;
      saveBlobUrl(url, name);
    });
    return () => { stopped = true; };
  }, [started, url, name, hash]);

  const status = changed
    ? t('This file was changed. Not saved.')
    : media.error
    ? t('Could not download. Tap to retry.')
    : media.src
      ? t('Downloaded. Tap to save again.')
      : started
        ? media.progress !== undefined
          ? tf('Downloading {percent}%', { percent: Math.round(media.progress * 100) })
          : t('Downloading…')
        : file?.size ? `${formatBytes(file.size)} · ${t('Tap to download')}` : t('Tap to download');

  const button = (
    <button
      type="button"
      disabled={changed}
      onClick={() => {
        if (media.src) saveBlobUrl(media.src, name);
        else if (started) media.retry();
        else setStarted(true);
      }}
      className={cn(
        'flex w-72 max-w-full items-center gap-3 rounded-xl p-3 text-start text-sm transition-colors',
        framed ? 'border bg-muted/40 hover:bg-accent' : 'bg-black/5 hover:bg-black/10 dark:bg-white/5 dark:hover:bg-white/10',
      )}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        {started && !media.src && !media.error ? (
          <Loader2 className="size-5 animate-spin" />
        ) : media.src ? (
          <Download className="size-5" />
        ) : ARCHIVE.test(name) ? (
          <FileArchive className="size-5" />
        ) : (
          <FileText className="size-5" />
        )}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium" dir="ltr">
          {name}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{status}</span>
      </span>
    </button>
  );
  if (!type) return button;
  return (
    <div className="w-72 max-w-full space-y-1.5">
      {button}
      <Button type="button" variant="secondary" size="sm" className="w-full rounded-full pointer-coarse:h-11" onClick={() => setViewing(true)}><Eye /> {t('Open')}</Button>
      {viewing && <Suspense fallback={null}><FileViewer file={{ url: src, type, name, mime: file?.mime, hash }} onClose={() => setViewing(false)} /></Suspense>}
    </div>
  );
}
