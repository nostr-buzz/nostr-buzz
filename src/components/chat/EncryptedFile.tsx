import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Download, FileIcon, ImageOff, Loader2, Lock, Maximize2, RotateCcw } from 'lucide-react';
import { type CSSProperties, type ReactNode, type Ref, useContext, useState } from 'react';

import { VIDEO_NOTE_SIZE, VideoNote } from '@/components/chat/VideoNote';
import { ViewOnceFile } from '@/components/chat/ViewOnceFile';
import { VoiceText } from '@/components/chat/VoiceText';
import { AudioPlayer } from '@/components/media/AudioPlayer';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useBlobUrl } from '@/hooks/useBlobUrl';
import { useMediaViewer } from '@/hooks/useMediaViewer';
import { useNearViewport } from '@/hooks/useNearViewport';
import { supportsLiveCaptions } from '@/lib/calls/support';
import { getTagValue, isVideoNote } from '@/lib/dm/conversation';
import { AlbumContext } from '@/lib/dm/albumContext';
import { attachmentInfo, decryptedFileQuery } from '@/lib/dm/attachment';
import { cleanFileName, fileTypeOf, splitFileName, urlFileName } from '@/lib/dm/fileLabel';
import { useFileProgress } from '@/lib/dm/fileProgress';
import type { ChatMessage } from '@/lib/dm/types';
import { isViewOnce } from '@/lib/dm/viewOnce';
import { formatBytes } from '@/lib/format';
import { isImported } from '@/lib/move/imported';
import { fileNameFor } from '@/lib/media/blobs';
import { pauseOffscreen } from '@/lib/media/offscreen';
import { parseDim } from '@/lib/media/dimensions';
import { decodeWaveform } from '@/lib/media/waveform';
import { cn } from '@/lib/utils';

import { direction, t, tf } from '@/lib/i18n';
const MAX_AUTO_DOWNLOAD = 25 * 1024 * 1024;

/** Largest and smallest box a photo or video takes in the chat (CSS px). */
const MEDIA_MAX_WIDTH = 320;
const MEDIA_MAX_HEIGHT = 360;
const MEDIA_MIN_WIDTH = 150;
const MEDIA_MIN_HEIGHT = 110;

/**
 * The box a picture gets in the chat: scaled to fit, never tiny, never huge. Knowing it
 * up front means the bubble hugs the picture and nothing jumps when it finishes loading.
 */
function mediaBox(dim: { width: number; height: number } | undefined): { width: number; height: number } {
  if (!dim) return { width: 260, height: 195 };
  const scale = Math.min(MEDIA_MAX_WIDTH / dim.width, MEDIA_MAX_HEIGHT / dim.height);
  return {
    width: Math.round(Math.min(MEDIA_MAX_WIDTH, Math.max(MEDIA_MIN_WIDTH, dim.width * scale))),
    height: Math.round(Math.min(MEDIA_MAX_HEIGHT, Math.max(MEDIA_MIN_HEIGHT, dim.height * scale))),
  };
}

/**
 * NIP-17 kind 15 attachment: downloads the ciphertext, decrypts it on-device and renders it.
 * `tile`: a photo of an album, filling its cell of the album's grid.
 */
export function EncryptedFile(props: { message: ChatMessage; tile?: boolean }) {
  // Nothing of a view once message downloads before it is opened.
  return isViewOnce(props.message) ? <ViewOnceFile message={props.message} /> : <ChatFile {...props} />;
}

function ChatFile({ message, tile = false }: { message: ChatMessage; tile?: boolean }) {
  const { mimeType, kind, algorithm, size, remoteUrl, encrypted, supported } = attachmentInfo(message);
  const dim = parseDim(getTagValue(message, 'dim'));

  const viewer = useMediaViewer();
  const queryClient = useQueryClient();
  const album = useContext(AlbumContext);
  // The name the sender gave the file; one that came without is named after what it is.
  const givenName = cleanFileName(getTagValue(message, 'filename') ?? getTagValue(message, 'name')) ?? (encrypted ? undefined : urlFileName(remoteUrl));
  const fileType = fileTypeOf(mimeType);
  const madeUpName = fileNameFor('', mimeType, message.id.slice(0, 8));
  const name = givenName ?? (madeUpName.includes('.') || !fileType.extension ? madeUpName : `${madeUpName}.${fileType.extension}`);
  const [manual, setManual] = useState(false);
  // A file downloads once its bubble is close to the screen, not for every message of a long
  // chat at once. Its box has its final size from the start, so nothing moves when it arrives.
  const [placeholder, watch] = useState<HTMLElement | null>(null);
  const near = useNearViewport(placeholder);
  /** Asked for before it is near: the voice message above it ended, or play was pressed. */
  const [asked, setAsked] = useState(false);
  /** Real size of a picture that came without a `dim` tag, known once it has loaded. */
  const [loadedDim, setLoadedDim] = useState<{ width: number; height: number }>();
  const box = mediaBox(dim ?? loadedDim);
  const boxStyle = tile ? undefined : { width: box.width, aspectRatio: `${box.width} / ${box.height}` };
  const autoDownload = !size || size <= MAX_AUTO_DOWNLOAD;

  const wanted = (autoDownload && (near || asked)) || manual;

  // From another app: its file is on this device or nowhere.
  const brought = isImported(message);
  const query = useQuery({
    ...decryptedFileQuery(message),
    enabled: !message.localPreviewUrl && !!remoteUrl && encrypted && supported && wanted,
    retry: brought ? false : 1,
  });
  const decrypting = useFileProgress(message.id);

  // Files from apps that don't encrypt are still shown from memory, never from their address.
  const plain = useBlobUrl(!encrypted && !message.localPreviewUrl ? remoteUrl : undefined, kind, supported && wanted);
  const src = message.localPreviewUrl ?? (encrypted ? query.data : plain.src);
  /** 0..1 while it downloads, when the server tells how large the file is. */
  const progress = src ? undefined : encrypted ? decrypting : plain.progress;
  const uploading = message.status === 'sending' && !!message.localPreviewUrl;
  const isImage = mimeType.startsWith('image/');
  const isVideo = mimeType.startsWith('video/');
  const isAudio = mimeType.startsWith('audio/');
  // A voice message brings its shape and length, so it is drawn before the file arrives.
  const waveformTag = getTagValue(message, 'waveform');
  const durationTag = getTagValue(message, 'duration');
  const voice = isAudio ? decodeWaveform(waveformTag, durationTag) : undefined;
  const videoNote = isVideo && isVideoNote(message);

  // One shape while it loads and after, so a voice message asked to play keeps that wish.
  const audioPlayer = (
    <div ref={src ? undefined : watch} className="flex flex-col gap-0.5">
      <AudioPlayer src={src} loading={!src && wanted} loadProgress={progress} onRequestLoad={() => setAsked(true)}
        name={src ? name : undefined} seed={message.id} waveform={voice} chain={!!voice} />
      {src && !uploading && supportsLiveCaptions() && <VoiceText src={src} id={message.id} />}
    </div>
  );
  const fileTitle = givenName ? <FileName name={givenName} /> : (
    <span className="block truncate font-medium">{fileType.extension ? `${fileType.label} · ${fileType.extension.toUpperCase()}` : fileType.label}</span>
  );
  const fileDetail = (
    <span className="flex items-center gap-1 text-xs opacity-75">
      {encrypted && <><Lock className="size-3" /> {t('Encrypted')}</>}
      {encrypted && size ? ' · ' : ''}{size ? formatBytes(size) : ''}
    </span>
  );

  // A photo of an album opens with the album's other photos (those already here) to page through.
  const open = (current: string) => {
    const photos = (tile && album ? album : [message]).flatMap((photo) => {
      const url = photo.id === message.id ? current : photo.localPreviewUrl ?? queryClient.getQueryData<string>(decryptedFileQuery(photo).queryKey);
      return url ? [{ id: photo.id, item: { kind: 'image' as const, src: url, name: fileNameFor('', mimeType, photo.id.slice(0, 8)) } }] : [];
    });
    viewer.open(photos.map(({ item }) => item), Math.max(0, photos.findIndex(({ id }) => id === message.id)));
  };

  if (!remoteUrl && !message.localPreviewUrl) {
    return <FileNotice icon={<AlertTriangle className="size-4" />} text={t('Invalid file link.')} />;
  }
  if (!supported) {
    return <FileNotice icon={<AlertTriangle className="size-4" />} text={algorithm ? tf('Unsupported encryption ({algorithm}).', { algorithm }) : t('Invalid file link.')} />;
  }

  if (!src) {
    if (brought && query.isError) {
      const missing = t('Not on this device. Import the chat again to see it.');
      return tile
        ? <span role="img" aria-label={missing} title={missing} className="grid size-full place-items-center bg-black/10 dark:bg-white/5"><ImageOff className="size-5" /></span>
        : <FileNotice icon={<ImageOff className="size-4 shrink-0" />} text={missing} />;
    }
    if (query.isError || plain.error) {
      if (tile) {
        return (
          <span className="grid size-full place-items-center bg-black/10 dark:bg-white/5">
            <Button size="icon" variant="secondary" className="rounded-full" aria-label={t('Couldn\'t load file.') + ' ' + t('Retry')}
              onClick={() => (encrypted ? void query.refetch() : plain.retry())}>
              <RotateCcw />
            </Button>
          </span>
        );
      }
      return (
        <div className="flex items-center gap-2 rounded-lg bg-black/5 p-3 text-sm dark:bg-white/5">
          <AlertTriangle className="size-4 shrink-0 text-destructive" />
          <span className="flex-1">{t('Couldn\'t load file.')}</span>
          <Button size="xs" variant="outline" className="pointer-coarse:h-11 pointer-coarse:px-3" onClick={() => (encrypted ? void query.refetch() : plain.retry())}>
            {t('Retry')}
          </Button>
        </div>
      );
    }
    if (!autoDownload && !manual) {
      if (tile) {
        return (
          <span className="grid size-full place-items-center bg-black/10 dark:bg-white/5">
            <Button size="icon" variant="secondary" className="rounded-full" aria-label={`${t('Download file')} · ${formatBytes(size)}`} onClick={() => setManual(true)}>
              <Download />
            </Button>
          </span>
        );
      }
      return (
        <button
          type="button"
          onClick={() => setManual(true)}
          className="flex w-64 max-w-full items-center gap-3 rounded-lg bg-black/5 p-3 text-start text-sm transition-colors hover:bg-black/10 dark:bg-white/5 dark:hover:bg-white/10"
        >
          <Download className="size-5 shrink-0" />
          <span>
            <span className="block font-medium">{t('Download file')}</span>
            <span className="block text-xs opacity-75">
              {givenName ?? fileType.label} · {formatBytes(size)}
            </span>
          </span>
        </button>
      );
    }
    if (isAudio) return audioPlayer;
    if (videoNote) return <Placeholder ref={watch} progress={progress} className={cn('rounded-full', VIDEO_NOTE_SIZE)} />;
    if (isImage || isVideo) {
      return <Placeholder ref={watch} progress={progress} className={tile ? 'size-full' : 'rounded-xl'} style={boxStyle} />;
    }
    return (
      <div ref={watch} className="flex w-64 max-w-full items-center gap-3 rounded-lg bg-black/5 p-3 text-sm dark:bg-white/5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
          {progress !== undefined ? <DownloadRing progress={progress} bare /> : <Loader2 className="size-5 motion-safe:animate-spin" />}
        </span>
        <span className="min-w-0">{fileTitle}{fileDetail}</span>
      </div>
    );
  }

  if (isImage) {
    return (
      <>
        <button
          type="button"
          onClick={() => open(src)}
          className={cn('relative block max-w-full overflow-hidden bg-black/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:bg-white/5',
            tile ? 'size-full focus-visible:ring-inset' : 'rounded-xl')}
          style={boxStyle}
          aria-label={t('Open photo')}
        >
          <img
            src={src}
            alt=""
            draggable={false}
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget;
              if (!dim && naturalWidth > 0 && naturalHeight > 0) setLoadedDim({ width: naturalWidth, height: naturalHeight });
            }}
            // Without a known size the box takes the picture's shape once it has loaded:
            // until then only the placeholder shows, never a wrongly cropped picture.
            className={cn('size-full object-cover', uploading ? 'opacity-60' : !tile && !dim && !loadedDim && 'opacity-0')}
          />
          {uploading && (
            <span className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="size-8 animate-spin text-white drop-shadow" />
            </span>
          )}
        </button>
      </>
    );
  }

  if (videoNote) {
    const seconds = Number(durationTag);
    return <VideoNote src={src} duration={Number.isFinite(seconds) && seconds > 0 ? seconds : undefined} sending={uploading} />;
  }

  if (isVideo) {
    return (
      <div className="group relative max-w-full" style={boxStyle}>
        <video ref={pauseOffscreen} src={src} controls playsInline preload="metadata" className="size-full rounded-xl bg-black object-contain" />
        {uploading && <SendingBadge progress={message.compressing} />}
        <button
          type="button"
          aria-label={t('Full screen')}
          onClick={() => viewer.open([{ kind: 'video', src, name }])}
          className="absolute top-2 end-2 flex size-8 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none pointer-coarse:size-11 pointer-coarse:opacity-100"
        >
          <Maximize2 className="size-4" />
        </button>
      </div>
    );
  }

  if (isAudio) return audioPlayer;

  return (
    <a
      href={src}
      download={name}
      className="flex w-64 max-w-full items-center gap-3 rounded-lg bg-black/5 p-3 text-sm transition-colors hover:bg-black/10 dark:bg-white/5 dark:hover:bg-white/10"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        {uploading ? <Loader2 className="size-5 animate-spin" /> : <FileIcon className="size-5" />}
      </span>
      <span className="min-w-0">{fileTitle}{fileDetail}</span>
    </a>
  );
}

/** A file's name on one line. Too long, it is cut in the middle: the ending stays in sight. */
function FileName({ name }: { name: string }) {
  const [stem, ending] = splitFileName(name);
  // An Arabic, Persian or Hebrew name reads from the right, its ending last. Its letters join, so
  // it is cut in one place only.
  const rtl = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(stem);
  // A few letters before the ending stay too ("holiday pho…2024.pdf").
  const keep = !rtl && stem.length > 12 ? 4 : 0;
  return (
    <span dir={rtl ? 'rtl' : 'ltr'} title={name} className={cn('flex min-w-0 font-medium', (direction() === 'rtl') !== rtl && 'justify-end')}>
      <span dir="auto" className="truncate">{keep ? stem.slice(0, -keep) : stem}</span>
      <span className="shrink-0 whitespace-pre">{keep ? stem.slice(-keep) : ''}{ending}</span>
    </span>
  );
}

/** The box a photo, video or video message will fill, with how far its download is once that is known. */
function Placeholder({ ref, progress, className, style }: { ref: Ref<HTMLDivElement>; progress?: number; className?: string; style?: CSSProperties }) {
  return (
    <div ref={ref} className={cn('relative max-w-full overflow-hidden', className)} style={style}>
      <Skeleton className="size-full rounded-none" />
      {progress !== undefined && (
        <span className="absolute inset-0 grid place-items-center">
          <DownloadRing progress={progress} />
        </span>
      )}
    </div>
  );
}

/** A ring that fills as the file downloads, with the percent inside. `bare`: no backdrop of its own. */
function DownloadRing({ progress, bare = false }: { progress: number; bare?: boolean }) {
  const percent = Math.round(progress * 100);
  const circumference = 2 * Math.PI * 17;
  return (
    <span role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={tf('Downloading {percent}%', { percent })}
      className={cn('relative grid shrink-0 place-items-center', bare ? 'size-10' : 'size-11 rounded-full bg-black/55 text-white backdrop-blur-sm')}>
      <svg viewBox="0 0 40 40" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
        <circle cx="20" cy="20" r="17" fill="none" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" />
        <circle cx="20" cy="20" r="17" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"
          strokeDasharray={circumference} strokeDashoffset={circumference * (1 - progress)}
          className="transition-[stroke-dashoffset] duration-300 motion-reduce:transition-none" />
      </svg>
      <span aria-hidden="true" className="text-[10px] font-bold tabular-nums">{percent}</span>
    </span>
  );
}

/** On a video being sent: how far its compression is, then that it's on its way. */
function SendingBadge({ progress }: { progress?: number }) {
  const percent = progress === undefined ? undefined : Math.round(progress * 100);
  const circumference = 2 * Math.PI * 7;
  return (
    <span role="status" className="pointer-events-none absolute top-2 start-2 flex items-center gap-1.5 rounded-full bg-black/60 py-1 ps-1.5 pe-2.5 text-xs font-medium text-white backdrop-blur-sm">
      {percent === undefined ? (
        <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
      ) : (
        <svg viewBox="0 0 18 18" className="size-4 -rotate-90" aria-hidden="true">
          <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeOpacity="0.3" strokeWidth="2.5" />
          <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
            strokeDasharray={circumference} strokeDashoffset={circumference * (1 - percent / 100)}
            className="transition-[stroke-dashoffset] duration-300 motion-reduce:transition-none" />
        </svg>
      )}
      <span className="tabular-nums">{percent === undefined ? t('Sending…') : tf('Compressing {n}%', { n: percent })}</span>
    </span>
  );
}

function FileNotice({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-black/5 p-3 text-sm dark:bg-white/5">
      {icon}
      <span>{text}</span>
    </div>
  );
}
