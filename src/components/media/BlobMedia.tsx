import { Download, FileArchive, FileText, ImageOff, Loader2, Maximize2, Play, RotateCcw, VolumeX } from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';

import { AudioPlayer } from '@/components/media/AudioPlayer';
import { AvatarImage } from '@/components/ui/avatar';
import { autoplayAllowed, claimAutoplay, useAutoplayInView } from '@/hooks/useAutoplayInView';
import { useBlobUrl, useNearViewport, usePictureKind } from '@/hooks/useBlobUrl';
import { type BlobKind, fileNameFor, peekBlobUrl, saveBlobUrl } from '@/lib/media/blobs';
import { useMediaSize } from '@/hooks/useMediaSize';
import { fittedMediaStyle, frameRatio, type MediaSize } from '@/lib/media/dimensions';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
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

/**
 * A picture shown from memory (blob:), downloaded when it comes near the screen. The original
 * address never reaches the page.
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
          {!ready && <div className="size-full min-h-24 animate-pulse bg-muted motion-reduce:animate-none" aria-hidden="true" />}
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
                !ready && 'absolute inset-0 opacity-0',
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
 * A video in a post or message: a cover with a play button; tapping downloads it into memory
 * (with progress) and plays it with sound and controls. With `autoplay` (feeds) it also plays by
 * itself, muted and once, while it is the most visible video on screen, and pauses when scrolled
 * away; a tap then turns the sound and the controls on. The box keeps the video's shape (its
 * `dim`, else the cover's, else 16:9) from the first frame, so starting playback doesn't move
 * the page.
 */
export function BlobVideo({ src, poster, size: given, fullMedia, fill, lazy, autoplay = false, onExpand, className }: {
  src: string;
  poster?: string;
  /** Load the cover only when near the screen (default), or at once. */
  lazy?: boolean;
  size?: MediaSize;
  fullMedia?: boolean;
  /** Fill the parent (a slide) instead of taking the video's own shape; the video covers it. */
  fill?: boolean;
  /** Play muted while on screen, unless the user asked for less motion or less data. */
  autoplay?: boolean;
  onExpand?: () => void;
  className?: string;
}) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const player = useRef<HTMLVideoElement>(null);
  const [allowed] = useState(autoplayAllowed);
  const auto = autoplay && allowed;
  const inView = useAutoplayInView(node, auto);
  /** The user tapped it: sound and controls. */
  const [started, setStarted] = useState(false);
  /** It began by itself, muted, because it is on screen. */
  const [autoStarted, setAutoStarted] = useState(false);
  const wanted = started || autoStarted;
  const media = useBlobUrl(src, 'video', wanted);
  if (inView && !autoStarted) setAutoStarted(true);
  // Scrolled past before it arrived: the download stops.
  else if (!inView && autoStarted && !started && !media.src && !media.error) setAutoStarted(false);

  useEffect(() => {
    const video = player.current;
    if (!auto || !video) return;
    if (inView) video.play().catch(() => undefined);
    else video.pause();
  }, [auto, inView, media.src]);

  // A video the user started keeps its turn while it stays on screen.
  useEffect(() => {
    if (auto && started && node) claimAutoplay(node);
  }, [auto, started, node]);

  const unmute = () => {
    setStarted(true);
    const video = player.current;
    if (!video) return;
    video.muted = false;
    video.play().catch(() => undefined);
  };
  const { size, learn } = useMediaSize(src, given, !fill);
  const ratio = frameRatio(size, 16 / 9, fullMedia || fill ? 0.5 : 0.75, fullMedia || fill ? 2.4 : 1.9);
  const style = fill ? undefined : fullMedia ? fittedMediaStyle(ratio) : { aspectRatio: ratio };
  const filled = fill && 'absolute inset-0 size-full rounded-none';

  if (media.src) {
    return (
      <div ref={auto ? setNode : undefined} className={cn('group relative overflow-hidden rounded-xl bg-black', filled, className)} style={style}>
        <video
          ref={player}
          src={media.src}
          controls={started}
          autoPlay={started}
          muted={!started}
          playsInline
          onLoadedMetadata={(event) => {
            const video = event.currentTarget;
            if (video.videoWidth > 0 && video.videoHeight > 0) learn({ width: video.videoWidth, height: video.videoHeight });
          }}
          className={cn('absolute inset-0 size-full animate-in fade-in-0 motion-reduce:animate-none', 'object-contain')}
        />
        {!started && (
          <button
            type="button"
            aria-label={t('Unmute')}
            onClick={unmute}
            className="absolute inset-0 size-full focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none focus-visible:ring-inset"
          >
            <span aria-hidden="true" className="absolute end-2 bottom-2 flex size-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm">
              <VolumeX className="size-4" />
            </span>
          </button>
        )}
        {onExpand && (
          <button
            type="button"
            aria-label={t('Full screen')}
            onClick={() => {
              // In a feed the viewer takes over: two copies never play at once.
              if (auto) player.current?.pause();
              onExpand();
            }}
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
      ref={auto ? setNode : undefined}
      type="button"
      onClick={() => {
        if (started || media.error) media.retry();
        setStarted(true);
      }}
      aria-label={media.error ? t('Video did not load. Try again') : t('Play video')}
      style={style}
      className={cn(
        'relative flex w-full items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-stone-800 to-stone-950 text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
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
        {wanted && !media.error ? (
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
export function BlobAudio({ src, framed = true }: { src: string; framed?: boolean }) {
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
      className={framed ? 'rounded-2xl border bg-muted/40 p-2.5' : 'py-0.5'}
    />
  );
}

const ARCHIVE = /\.(?:zip|rar|7z|gz|tar)$/i;

/** A file link in a post: downloads into memory (with progress) and saves under its own name. */
export function RemoteFileCard({ src, framed = true }: { src: string; framed?: boolean }) {
  const name = fileNameFor(src);
  const [started, setStarted] = useState(false);
  const media = useBlobUrl(src, 'file', started);
  const saved = useRef(false);

  // Save as soon as the download finishes (once).
  useEffect(() => {
    if (started && media.src && !saved.current) {
      saved.current = true;
      saveBlobUrl(media.src, name);
    }
  }, [started, media.src, name]);

  const status = media.error
    ? t('Could not download. Tap to retry.')
    : media.src
      ? t('Downloaded. Tap to save again.')
      : started
        ? media.progress !== undefined
          ? tf('Downloading {percent}%', { percent: Math.round(media.progress * 100) })
          : t('Downloading…')
        : t('Tap to download');

  return (
    <button
      type="button"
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
}
