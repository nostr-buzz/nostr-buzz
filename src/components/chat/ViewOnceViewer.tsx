import { X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { ViewOnceIcon } from '@/components/chat/ViewOnceIcon';
import { AudioPlayer } from '@/components/media/AudioPlayer';
import { ProgressRing } from '@/components/media/BlobMedia';
import { ImageStage } from '@/components/media/MediaViewer';
import { useBackDismiss } from '@/hooks/useBackDismiss';
import { useDM } from '@/hooks/useDM';
import { useBarColor } from '@/lib/barColor';
import { attachmentInfo, downloadAttachment } from '@/lib/dm/attachment';
import { getTagValue } from '@/lib/dm/conversation';
import { useFileProgress } from '@/lib/dm/fileProgress';
import type { ChatMessage } from '@/lib/dm/types';
import { t } from '@/lib/i18n';
import { MAX_MEDIA_BYTES } from '@/lib/media/blobs';
import { decodeWaveform } from '@/lib/media/waveform';
import { cn } from '@/lib/utils';

type State = { status: 'loading' } | { status: 'failed' } | { status: 'gone' } | { status: 'shown'; src: string };

/**
 * Opens a view once message. It counts as opened when its file is here and about to show, so a
 * download that fails can be tried again. The file lives in memory only, until this closes. There is
 * no save, share or full screen, and nothing shows while the app is in the background.
 */
export function ViewOnceViewer({ message, onClose }: { message: ChatMessage; onClose: () => void }) {
  const { openViewOnce } = useDM();
  const { kind } = attachmentInfo(message);
  const content = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [away, setAway] = useState(false);
  const [fade, setFade] = useState(0);
  const progress = useFileProgress(message.id);
  useBarColor('#000000');
  useBackDismiss(true, onClose);

  const load = useEffectEvent((signal: AbortSignal) => downloadAttachment(message, signal, MAX_MEDIA_BYTES[kind]));
  const open = useEffectEvent(() => openViewOnce(message));
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let src: string | undefined;
    void (async () => {
      try {
        const blob = await load(signal);
        if (signal.aborted) return;
        const first = await open();
        if (signal.aborted) return;
        if (!first) {
          setState({ status: 'gone' });
          return;
        }
        src = URL.createObjectURL(blob);
        setState({ status: 'shown', src });
      } catch {
        if (!signal.aborted) setState({ status: 'failed' });
      }
    })();
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [attempt]);

  // The app switcher keeps a picture of the screen: it gets a black one.
  useEffect(() => {
    const look = () => {
      const hidden = document.visibilityState === 'hidden';
      setAway(hidden);
      if (hidden) for (const media of content.current?.querySelectorAll<HTMLMediaElement>('video, audio') ?? []) media.pause();
    };
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);

  const src = state.status === 'shown' ? state.src : undefined;
  return (
    <DialogPrimitive.Root open onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0" style={{ opacity: 1 - fade * 0.75 }} />
        <DialogPrimitive.Content ref={content} aria-describedby={undefined}
          onContextMenu={(event) => event.preventDefault()}
          onDragStart={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            content.current?.focus();
          }}
          className="fixed inset-0 z-[60] text-white outline-none select-none [-webkit-touch-callout:none] duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0 print:hidden"
        >
          <DialogPrimitive.Title className="sr-only">{t('View once')}</DialogPrimitive.Title>
          <div className={cn('absolute inset-0', away && 'invisible')}>
            {src && kind === 'image' ? (
              <ImageStage media={{ src, loading: false, retry: () => undefined }} onSwipe={() => undefined} onClose={onClose} onFade={setFade} onGrown={() => undefined} />
            ) : (
              <div className="flex size-full items-center justify-center px-4 pt-20 pb-20">
                {src && kind === 'video' ? (
                  <video src={src} controls autoPlay playsInline disablePictureInPicture disableRemotePlayback controlsList="nodownload noremoteplayback"
                    className="max-h-full max-w-full rounded-lg bg-black" />
                ) : src ? (
                  <div className="w-full max-w-sm rounded-3xl bg-white/10 p-4">
                    <AudioPlayer src={src} seed={message.id} waveform={decodeWaveform(getTagValue(message, 'waveform'), getTagValue(message, 'duration'))} className="w-full" />
                  </div>
                ) : state.status === 'loading' ? (
                  <ProgressRing progress={progress} className="size-16" />
                ) : (
                  <div className="flex flex-col items-center gap-3 text-center text-sm text-white/85">
                    <p role="alert">{state.status === 'gone' ? t('Already opened on another device.') : t("Couldn't load file.")}</p>
                    {state.status === 'failed' && (
                      <button type="button" onClick={() => { setState({ status: 'loading' }); setAttempt((count) => count + 1); }}
                        className="min-h-11 rounded-full bg-white/15 px-4 font-semibold text-white transition-colors hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
                        {t('Try again')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 bg-black/50 px-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3 sm:px-5" style={{ opacity: 1 - fade }}>
            <ViewOnceIcon className="mx-1 size-6 shrink-0" />
            <span className="min-w-0 flex-1 text-sm font-semibold">{src ? t("Close it and it's gone") : t('View once')}</span>
            <DialogPrimitive.Close aria-label={t('Close')} title={t('Close')}
              className="pointer-events-auto grid size-11 shrink-0 place-items-center rounded-full bg-black/35 text-white transition-colors hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
              <X className="size-5" />
            </DialogPrimitive.Close>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
