import { CameraOff, Flashlight, FlashlightOff, ImageUp, Loader2, RotateCw, SwitchCamera } from 'lucide-react';
import { type ChangeEvent, useEffect, useEffectEvent, useRef, useState } from 'react';

import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { decodeQr } from '@/lib/qr';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
type CameraProblem = 'blocked' | 'missing' | 'busy' | 'stopped';
type CameraStatus = 'starting' | 'live' | CameraProblem;

const problems: Record<CameraProblem, { title: string; hint: string }> = {
  blocked: { title: t('Camera is blocked'), hint: t('Allow camera access in your browser settings, or use a photo of the code.') },
  missing: { title: t('No camera found'), hint: t('Use a photo of the code instead.') },
  busy: { title: t('Camera is in use'), hint: t('Close other apps using the camera, then try again.') },
  stopped: { title: t('Camera stopped'), hint: t('Try again, or use a photo of the code.') },
};

/** Return a message to keep scanning, or accept the code and leave the scanner. */
export function QrScanner({ onText }: { onText: (text: string) => string | undefined }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingPhoto = useRef<File | undefined>(undefined);
  const accepted = useRef(false);
  const trackRef = useRef<MediaStreamTrack | undefined>(undefined);
  const [status, setStatus] = useState<CameraStatus>('starting');
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [attempt, setAttempt] = useState(0);
  const [canFlip, setCanFlip] = useState(false);
  const [torch, setTorch] = useState<'none' | 'off' | 'on'>('none');
  const [error, setError] = useState<string>();

  const report = (text: string) => {
    if (!fileRef.current || accepted.current) return true;
    const message = onText(text);
    accepted.current = !message;
    setError(message);
    return accepted.current;
  };
  const reportFrame = useEffectEvent(report);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    let lastUnknown = '';

    const scan = async () => {
      if (stopped || accepted.current) return;
      if (!document.hidden && !pendingPhoto.current && video.readyState >= 2) {
        try {
          const text = await decodeQr(video, canvas);
          if (stopped) return;
          if (!pendingPhoto.current && text && text !== lastUnknown) {
            if (reportFrame(text)) return;
            lastUnknown = text;
          }
        } catch {
          // A frame that can't be read is just skipped.
        }
      }
      if (!stopped) timer = window.setTimeout(() => void scan(), 150);
    };

    void (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('missing');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
      } catch (error) {
        const name = error instanceof DOMException ? error.name : '';
        const problem: CameraProblem = name === 'NotAllowedError' || name === 'SecurityError' ? 'blocked'
          : name === 'NotReadableError' || name === 'AbortError' ? 'busy' : 'missing';
        if (!stopped) setStatus(problem);
        return;
      }
      if (stopped) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        if (!stopped) {
          for (const track of stream.getTracks()) track.stop();
          video.srcObject = null;
          setStatus('stopped');
        }
        return;
      }
      if (stopped) return;

      const [track] = stream.getVideoTracks();
      trackRef.current = track;
      // The system took the camera away (another app, a call, a pulled plug): the picture would freeze.
      track?.addEventListener('ended', () => {
        if (stopped) return;
        stopped = true;
        window.clearTimeout(timer);
        for (const other of stream?.getTracks() ?? []) other.stop();
        video.srcObject = null;
        trackRef.current = undefined;
        setTorch('none');
        setStatus('stopped');
      }, { once: true });
      const capabilities = track?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
      setTorch(capabilities?.torch ? 'off' : 'none');
      setStatus('live');
      navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          if (!stopped) setCanFlip(devices.filter((device) => device.kind === 'videoinput').length > 1);
        })
        .catch(() => undefined);
      void scan();
    })();

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
      video.srcObject = null;
      trackRef.current = undefined;
    };
  }, [facing, attempt]);

  const flip = () => {
    setStatus('starting');
    setTorch('none');
    setFacing((current) => (current === 'environment' ? 'user' : 'environment'));
  };

  const toggleTorch = () => {
    const next = torch === 'on' ? 'off' : 'on';
    const constraint = { torch: next === 'on' } as MediaTrackConstraintSet;
    const track = trackRef.current;
    track
      ?.applyConstraints({ advanced: [constraint] })
      .then(() => { if (trackRef.current === track) setTorch(next); })
      .catch(() => { if (trackRef.current === track) setTorch('none'); });
  };

  const onPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    pendingPhoto.current = file;
    setError(undefined);
    const isCurrent = () => fileRef.current && pendingPhoto.current === file && !accepted.current;
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(file);
      if (!isCurrent()) return;
      const text = await decodeQr(bitmap, document.createElement('canvas'), true);
      if (!isCurrent()) return;
      if (text) report(text);
      else setError(t('No QR code found. Try a sharper photo.'));
    } catch {
      if (isCurrent()) setError(t('Could not read that photo. Choose another image.'));
    } finally {
      bitmap?.close();
      if (pendingPhoto.current === file) pendingPhoto.current = undefined;
    }
  };

  const retry = () => {
    setError(undefined);
    setStatus('starting');
    setAttempt((current) => current + 1);
  };

  const problem = status === 'starting' || status === 'live' ? undefined : problems[status];
  const unavailable = !!problem;

  return (
    <>
      {/* A size container: the frame below is sized from this area, not from the screen. */}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-black text-white [container-type:size]">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          aria-label={t('Camera preview')}
          className={cn('size-full object-cover', facing === 'user' && '-scale-x-100', unavailable && 'hidden')}
        />
        <canvas ref={canvasRef} hidden />
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(event) => void onPhoto(event)} />

        {problem ? (
          <ScrollArea className="size-full" viewportClassName="flex flex-col items-center justify-center-safe gap-3 overscroll-contain px-8 text-center">
            <span className="flex size-16 items-center justify-center rounded-full bg-white/10">
              <CameraOff className="size-7" />
            </span>
            <p className="font-display text-lg font-bold">{problem.title}</p>
            <p role="status" className="max-w-xs text-sm text-white/80">
              {error ?? problem.hint}
            </p>
          </ScrollArea>
        ) : (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-5 [@container(max-height:14rem)]:gap-2">
            {/* Square at any size: as wide as the area allows, leaving room for the line below it.
                It never shrinks, so a short area (an open keyboard, a phone on its side) cannot squash it
                into a strip or cut its corners off. */}
            <div className="relative aspect-square w-[max(min(4rem,calc(100cqh_-_1rem)),min(70cqw,18rem,calc(100cqh_-_6rem)))] shrink-0 rounded-3xl shadow-[0_0_0_100vmax_rgb(0_0_0/0.55)]">
              <span className="absolute top-0 left-0 size-[min(2.5rem,30%)] rounded-tl-3xl border-t-4 border-l-4 border-amber-400" />
              <span className="absolute top-0 right-0 size-[min(2.5rem,30%)] rounded-tr-3xl border-t-4 border-r-4 border-amber-400" />
              <span className="absolute bottom-0 left-0 size-[min(2.5rem,30%)] rounded-bl-3xl border-b-4 border-l-4 border-amber-400" />
              <span className="absolute right-0 bottom-0 size-[min(2.5rem,30%)] rounded-br-3xl border-r-4 border-b-4 border-amber-400" />
              {status === 'live' && <span className="qr-scan-line absolute inset-x-5 h-0.5 rounded-full bg-amber-400 shadow-[0_0_12px_2px_rgb(251_191_36/0.7)]" />}
              {status === 'starting' && (
                <span className="absolute inset-0 flex items-center justify-center">
                  <Loader2 className="size-8 animate-spin text-amber-400" aria-label={t('Starting camera')} />
                </span>
              )}
            </div>
            {/* With no room under the frame, the hint is only read out and an error floats over the picture. */}
            <p
              role="status"
              className={cn(
                'relative mx-3 rounded-xl px-4 py-1.5 text-center text-sm font-medium',
                error ? 'bg-destructive text-white [@container(max-height:8rem)]:absolute [@container(max-height:8rem)]:bottom-2' : 'bg-black/50 [@container(max-height:8rem)]:sr-only',
              )}
            >
              {error ?? t('Hold the code inside the frame')}
            </p>
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center justify-center gap-4 bg-black px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] text-white">
        {unavailable ? (
          <>
            <Button variant="secondary" className="rounded-full" onClick={retry}>
              <RotateCw /> {t('Try again')}
            </Button>
            <Button className="rounded-full" onClick={() => fileRef.current?.click()}>
              <ImageUp /> {t('Choose photo')}
            </Button>
          </>
        ) : (
          <>
            <CameraButton label={t('Scan from a photo')} onClick={() => fileRef.current?.click()}>
              <ImageUp className="size-5" />
            </CameraButton>
            {torch !== 'none' && (
              <CameraButton label={torch === 'on' ? t('Turn flashlight off') : t('Turn flashlight on')} active={torch === 'on'} onClick={toggleTorch}>
                {torch === 'on' ? <Flashlight className="size-5" /> : <FlashlightOff className="size-5" />}
              </CameraButton>
            )}
            {canFlip && (
              <CameraButton label={t('Switch camera')} onClick={flip}>
                <SwitchCamera className="size-5" />
              </CameraButton>
            )}
          </>
        )}
      </div>
    </>
  );
}

function CameraButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'flex size-12 items-center justify-center rounded-full backdrop-blur-md transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-none motion-reduce:transition-none',
        active ? 'bg-amber-400 text-stone-950' : 'bg-white/15 text-white hover:bg-white/25',
      )}
    >
      {children}
    </button>
  );
}
