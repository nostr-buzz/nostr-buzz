import { Loader2, Play, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { PLAY_EVENT } from '@/components/media/AudioPlayer';
import { formatClock as clock } from '@/lib/format';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Size of a video message in the chat, also used for its placeholder. */
export const VIDEO_NOTE_SIZE = 'size-52 sm:size-60';

const RING = 2 * Math.PI * 49;

function prefersStill(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/**
 * A round video message. While on screen it plays muted in a loop (or stands still, with reduced
 * motion). A tap plays it from the start with sound and another tap pauses; it goes back to the
 * silent loop when it ends, scrolls away, or another voice or video message starts.
 */
export function VideoNote({ src, duration, sending = false }: { src: string; duration?: number; sending?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const [sound, setSound] = useState(false);
  const [paused, setPaused] = useState(true);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(duration && duration > 0 ? duration : 0);
  const [still] = useState(prefersStill);

  useEffect(() => {
    const element = video.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
      if (!entry.isIntersecting) setSound(false);
    }, { threshold: 0.5 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The silent loop, only while on screen.
  useEffect(() => {
    const element = video.current;
    if (!element || sound) return;
    element.muted = true;
    element.loop = true;
    if (visible && !still) void element.play().catch(() => undefined);
    else element.pause();
  }, [visible, sound, still]);

  // Another voice or video message started.
  useEffect(() => {
    const onOther = (event: Event) => {
      if ((event as CustomEvent<HTMLMediaElement>).detail !== video.current) setSound(false);
    };
    window.addEventListener(PLAY_EVENT, onOther);
    return () => window.removeEventListener(PLAY_EVENT, onOther);
  }, []);

  const toggle = () => {
    const element = video.current;
    if (!element) return;
    if (!sound) {
      element.loop = false;
      element.muted = false;
      element.currentTime = 0;
      setTime(0);
      setSound(true);
      window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: element }));
      void element.play().catch(() => setSound(false));
      return;
    }
    if (element.paused) void element.play().catch(() => undefined);
    else element.pause();
  };

  const playing = sound && !paused;
  const progress = sound && length > 0 ? Math.min(1, time / length) : 0;

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={playing ? t('Pause video message') : t('Play video message')}
      className={cn(
        'relative block shrink-0 overflow-hidden rounded-full bg-black/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none dark:bg-white/5',
        VIDEO_NOTE_SIZE,
      )}
    >
      <video
        ref={video}
        src={src}
        muted
        playsInline
        preload="metadata"
        disablePictureInPicture
        aria-hidden="true"
        onLoadedMetadata={(event) => {
          const seconds = event.currentTarget.duration;
          if (!(duration && duration > 0) && Number.isFinite(seconds) && seconds > 0) setLength(seconds);
        }}
        onTimeUpdate={(event) => {
          if (sound) setTime(event.currentTarget.currentTime);
        }}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onEnded={() => setSound(false)}
        className="size-full object-cover"
      />
      {sound && length > 0 && (
        <svg viewBox="0 0 100 100" className="pointer-events-none absolute inset-0 size-full -rotate-90" aria-hidden="true">
          <circle cx="50" cy="50" r="49" fill="none" stroke="white" strokeOpacity="0.9" strokeWidth="2" strokeLinecap="round"
            strokeDasharray={RING} strokeDashoffset={RING * (1 - progress)}
            className="transition-[stroke-dashoffset] duration-300 ease-linear motion-reduce:transition-none" />
        </svg>
      )}
      {sending ? (
        <span className="absolute inset-0 grid place-items-center bg-black/30">
          <Loader2 className="size-8 text-white drop-shadow motion-safe:animate-spin" aria-label={t('Sending…')} />
        </span>
      ) : ((still && !sound) || (sound && paused)) && (
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="grid size-12 place-items-center rounded-full bg-black/50 text-white backdrop-blur-sm">
            <Play className="ms-0.5 size-6 fill-current" aria-hidden="true" />
          </span>
        </span>
      )}
      <span className="pointer-events-none absolute inset-x-0 bottom-3 mx-auto flex w-fit items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-xs leading-4 text-white tabular-nums backdrop-blur-sm">
        {!sound && <VolumeX className="size-3" aria-hidden="true" />}
        {clock(sound ? time : length)}
      </span>
    </button>
  );
}
