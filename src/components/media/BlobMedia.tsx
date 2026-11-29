import { Download, FileArchive, FileText, ImageOff, Loader2, Maximize2, Music, Play, RotateCcw } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { AvatarImage } from '@/components/ui/avatar';
import { useBlobUrl, useNearViewport } from '@/hooks/useBlobUrl';
import { fileNameFor, saveBlobUrl } from '@/lib/media/blobs';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

/** A round progress indicator: a spinner until the size is known, then a filling ring with %. */
export function ProgressRing({ progress, className }: { progress?: number; className?: string }) {
  const radius = 19;
  const circumference = 2 * Math.PI * radius;
  return (
    <span
      role="progressbar"
      aria-label="Loading"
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
}: {
  src: string;
  alt?: string;
  className?: string;
  imgClassName?: string;
  lazy?: boolean;
  onLoad?: (image: HTMLImageElement) => void;
  /** Shown instead of the retry tile when the picture can't load. */
  fallback?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNearViewport(box);
  const media = useBlobUrl(src, 'image', !lazy || near);

  return (
    <div ref={box} className={cn('relative overflow-hidden', className)}>
      {media.src ? (
        <img
          src={media.src}
          alt={alt}
          draggable={false}
          onLoad={(event) => onLoad?.(event.currentTarget)}
          className={cn('animate-in fade-in-0 duration-300', imgClassName)}
        />
      ) : media.error ? (
        (fallback ?? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              media.retry();
            }}
            className="flex size-full min-h-24 flex-col items-center justify-center gap-1 bg-muted text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <ImageOff className="size-5" />
            Tap to retry
          </button>
        ))
      ) : (
        <div className="size-full min-h-24 animate-pulse bg-muted" aria-hidden="true" />
      )}
    </div>
  );
}

/** An avatar picture from memory (blob:); the avatar's fallback shows until it loads. */
export function BlobAvatarImage({ src, alt = '', className }: { src?: string; alt?: string; className?: string }) {
  const media = useBlobUrl(sanitizeUrl(src), 'image');
  return media.src ? <AvatarImage src={media.src} alt={alt} className={className} /> : null;
}

/**
 * A video in a post: a cover with a play button; tapping downloads it into memory (with
 * progress) and plays it.
 */
export function BlobVideo({ src, poster, onExpand, className }: { src: string; poster?: string; onExpand?: () => void; className?: string }) {
  const [started, setStarted] = useState(false);
  const media = useBlobUrl(src, 'video', started);

  if (media.src) {
    return (
      <div className={cn('group relative overflow-hidden rounded-xl bg-black', className)}>
        <video src={media.src} controls autoPlay playsInline className="max-h-[70dvh] w-full animate-in fade-in-0" />
        {onExpand && (
          <button
            type="button"
            aria-label="Full screen"
            onClick={onExpand}
            className="absolute top-2 right-2 flex size-9 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
          >
            <Maximize2 className="size-4" />
          </button>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => (started ? media.retry() : setStarted(true))}
      aria-label={media.error ? 'Video did not load. Try again' : 'Play video'}
      className={cn(
        'relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-stone-800 to-stone-950 text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        className,
      )}
    >
      {poster && <BlobImage src={poster} className="absolute inset-0" imgClassName="size-full object-cover opacity-80" fallback={<span />} />}
      <span className="relative">
        {started && !media.error ? (
          <ProgressRing progress={media.progress} />
        ) : (
          <span className="flex size-14 items-center justify-center rounded-full bg-black/55 shadow-lg backdrop-blur-sm transition-transform hover:scale-105">
            {media.error ? <RotateCcw className="size-6" /> : <Play className="ml-0.5 size-6 fill-white" />}
          </span>
        )}
      </span>
      {media.error && <span className="absolute inset-x-0 bottom-2 px-3 text-center text-xs text-white/85">{media.error}</span>}
    </button>
  );
}

/** Audio in a post: tap to load it into memory, then it plays. */
export function BlobAudio({ src }: { src: string }) {
  const [started, setStarted] = useState(false);
  const media = useBlobUrl(src, 'audio', started);
  if (media.src) return <audio src={media.src} controls autoPlay className="w-72 max-w-full" />;
  return (
    <button
      type="button"
      onClick={() => (started ? media.retry() : setStarted(true))}
      className="flex w-72 max-w-full items-center gap-3 rounded-xl border bg-muted/40 p-3 text-left text-sm transition-colors hover:bg-accent"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        {started && !media.error ? <Loader2 className="size-5 animate-spin" /> : media.error ? <RotateCcw className="size-5" /> : <Music className="size-5" />}
      </span>
      <span className="min-w-0">
        <span className="block font-medium">Audio</span>
        <span className="block truncate text-xs text-muted-foreground">{media.error ? 'Could not load. Tap to retry.' : 'Tap to play'}</span>
      </span>
    </button>
  );
}

const ARCHIVE = /\.(?:zip|rar|7z|gz|tar)$/i;

/** A file link in a post: downloads into memory (with progress) and saves under its own name. */
export function RemoteFileCard({ src }: { src: string }) {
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
    ? 'Could not download. Tap to retry.'
    : media.src
      ? 'Downloaded. Tap to save again.'
      : started
        ? media.progress !== undefined
          ? `Downloading ${Math.round(media.progress * 100)}%`
          : 'Downloading…'
        : 'Tap to download';

  return (
    <button
      type="button"
      onClick={() => {
        if (media.src) saveBlobUrl(media.src, name);
        else if (started) media.retry();
        else setStarted(true);
      }}
      className="flex w-72 max-w-full items-center gap-3 rounded-xl border bg-muted/40 p-3 text-left text-sm transition-colors hover:bg-accent"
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
