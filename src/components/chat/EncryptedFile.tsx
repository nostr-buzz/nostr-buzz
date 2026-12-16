import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Download, FileIcon, Loader2, Lock, Maximize2, RotateCcw } from 'lucide-react';
import { useContext, useState } from 'react';

import { VIDEO_NOTE_SIZE, VideoNote } from '@/components/chat/VideoNote';
import { VoiceText } from '@/components/chat/VoiceText';
import { AudioPlayer } from '@/components/media/AudioPlayer';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useBlobUrl } from '@/hooks/useBlobUrl';
import { useMediaViewer } from '@/hooks/useMediaViewer';
import { supportsLiveCaptions } from '@/lib/calls/support';
import { getTagValue, isVideoNote } from '@/lib/dm/conversation';
import { AlbumContext } from '@/lib/dm/albumContext';
import { attachmentInfo, decryptedFileQuery } from '@/lib/dm/attachment';
import type { ChatMessage } from '@/lib/dm/types';
import { formatBytes } from '@/lib/format';
import { fileNameFor } from '@/lib/media/blobs';
import { parseDim } from '@/lib/media/dimensions';
import { decodeWaveform } from '@/lib/media/waveform';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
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
export function EncryptedFile({ message, tile = false }: { message: ChatMessage; tile?: boolean }) {
  const { mimeType, kind, algorithm, size, remoteUrl, encrypted, supported } = attachmentInfo(message);
  const dim = parseDim(getTagValue(message, 'dim'));

  const viewer = useMediaViewer();
  const queryClient = useQueryClient();
  const album = useContext(AlbumContext);
  const name = fileNameFor('', mimeType, message.id.slice(0, 8));
  const [manual, setManual] = useState(false);
  /** Real size of a picture that came without a `dim` tag, known once it has loaded. */
  const [loadedDim, setLoadedDim] = useState<{ width: number; height: number }>();
  const box = mediaBox(dim ?? loadedDim);
  const boxStyle = tile ? undefined : { width: box.width, aspectRatio: `${box.width} / ${box.height}` };
  const autoDownload = !size || size <= MAX_AUTO_DOWNLOAD;

  const query = useQuery({
    ...decryptedFileQuery(message),
    enabled: !message.localPreviewUrl && !!remoteUrl && encrypted && supported && (autoDownload || manual),
    retry: 1,
  });

  // Files from apps that don't encrypt are still shown from memory, never from their address.
  const plain = useBlobUrl(!encrypted && !message.localPreviewUrl ? remoteUrl : undefined, kind, supported && (autoDownload || manual));
  const src = message.localPreviewUrl ?? (encrypted ? query.data : plain.src);
  const uploading = message.status === 'sending' && !!message.localPreviewUrl;
  const isImage = mimeType.startsWith('image/');
  const isVideo = mimeType.startsWith('video/');
  const isAudio = mimeType.startsWith('audio/');
  // A voice message brings its shape and length, so it is drawn before the file arrives.
  const waveformTag = getTagValue(message, 'waveform');
  const durationTag = getTagValue(message, 'duration');
  const voice = isAudio ? decodeWaveform(waveformTag, durationTag) : undefined;
  const videoNote = isVideo && isVideoNote(message);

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
              {mimeType} · {formatBytes(size)}
            </span>
          </span>
        </button>
      );
    }
    if (isAudio) return <AudioPlayer loading waveform={voice} seed={message.id} />;
    if (videoNote) return <Skeleton className={cn('rounded-full', VIDEO_NOTE_SIZE)} />;
    return (
      <Skeleton
        className={cn('max-w-full', tile ? 'size-full rounded-none' : isImage || isVideo ? 'rounded-xl' : 'w-64 rounded-lg')}
        style={isImage || isVideo ? boxStyle : { height: 56 }}
      />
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
        <video src={src} controls playsInline preload="metadata" className="size-full rounded-xl bg-black object-contain" />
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

  if (isAudio) {
    if (!supportsLiveCaptions() || uploading) return <AudioPlayer src={src} name={name} seed={message.id} waveform={voice} />;
    return (
      <div className="flex flex-col gap-0.5">
        <AudioPlayer src={src} name={name} seed={message.id} waveform={voice} />
        <VoiceText src={src} id={message.id} />
      </div>
    );
  }

  return (
    <a
      href={src}
      download={name}
      className="flex w-64 max-w-full items-center gap-3 rounded-lg bg-black/5 p-3 text-sm transition-colors hover:bg-black/10 dark:bg-white/5 dark:hover:bg-white/10"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        {uploading ? <Loader2 className="size-5 animate-spin" /> : <FileIcon className="size-5" />}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{mimeType}</span>
        <span className="flex items-center gap-1 text-xs opacity-75">
          <Lock className="size-3" /> {t('Encrypted')}{size ? ` · ${formatBytes(size)}` : ''}
        </span>
      </span>
    </a>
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

function FileNotice({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-black/5 p-3 text-sm dark:bg-white/5">
      {icon}
      <span>{text}</span>
    </div>
  );
}
