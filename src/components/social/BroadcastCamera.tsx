import { Loader2, Mic, MicOff, RotateCcw, SwitchCamera } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { flipCamera, resumeBroadcast, toggleSound, useBroadcast } from '@/lib/social/broadcast';
import { cn } from '@/lib/utils';

/** What the host's camera sees, with its controls on top. */
export function BroadcastCamera({ className }: { className?: string }) {
  const { camera, phase, muted, facing } = useBroadcast();
  const video = useRef<HTMLVideoElement>(null);
  const [flipping, setFlipping] = useState(false);
  const [cameras, setCameras] = useState(1);

  useEffect(() => {
    if (video.current) video.current.srcObject = camera ?? null;
  }, [camera]);

  useEffect(() => {
    let open = true;
    navigator.mediaDevices?.enumerateDevices().then(
      devices => { if (open) setCameras(devices.filter(device => device.kind === 'videoinput').length); },
      () => undefined,
    );
    return () => { open = false; };
  }, [camera]);

  const control = 'size-11 rounded-full bg-black/60 text-white hover:bg-black/80 hover:text-white';
  return (
    <div className={cn('relative aspect-video w-full overflow-hidden bg-black', className)}>
      {/* Mirrored for its owner only, as in a mirror. */}
      <video ref={video} autoPlay playsInline muted aria-label={t('Your camera')}
        className={cn('size-full object-contain', facing === 'user' && '-scale-x-100')} />
      {!camera && <Loader2 aria-hidden="true" className="absolute inset-0 m-auto size-8 text-white motion-safe:animate-spin" />}
      {(phase === 'reconnecting' || phase === 'lost') && (
        <div role="status" className="absolute inset-0 grid place-items-center bg-black/70 p-6 text-center text-white">
          {phase === 'reconnecting' ? <p>{t('Reconnecting…')}</p> : (
            <div>
              <p>{t('Connection lost')}</p>
              <Button variant="secondary" size="sm" className="mt-3 rounded-full" onClick={resumeBroadcast}><RotateCcw aria-hidden="true" /> {t('Try again')}</Button>
            </div>
          )}
        </div>
      )}
      {camera && (
        <div className="absolute end-3 bottom-3 flex gap-2">
          {cameras > 1 && (
            <Button type="button" variant="ghost" size="icon" className={control} aria-label={t('Switch camera')} title={t('Switch camera')} disabled={flipping}
              onClick={() => {
                setFlipping(true);
                void flipCamera().finally(() => setFlipping(false));
              }}><SwitchCamera /></Button>
          )}
          <Button type="button" variant="ghost" size="icon" className={control} aria-pressed={muted}
            aria-label={muted ? t('Unmute') : t('Mute')} title={muted ? t('Unmute') : t('Mute')} onClick={toggleSound}>
            {muted ? <MicOff /> : <Mic />}
          </Button>
        </div>
      )}
    </div>
  );
}
