import { Download, Loader2, Pause, Play, RotateCcw, Volume1, Volume2, VolumeX } from 'lucide-react';
import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from 'react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Slider } from '@/components/ui/slider';
import { saveBlobUrl } from '@/lib/media/blobs';
import { loadWaveform, placeholderPeaks, type Waveform } from '@/lib/media/waveform';
import { cn } from '@/lib/utils';

import { formatClock } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
const RATES = [1, 1.5, 2, 0.75];
const RATE_KEY = 'nostr-buzz:audio-rate';
/**
 * Players announce when they start (the detail is their media element), so only one plays at a
 * time. Video messages playing with sound announce too.
 */
export const PLAY_EVENT = 'nostr-buzz:audio-play';
/**
 * A voice message that played to its end hands over to the next one below it in the same chat:
 * sent to that player's root, with the speed to go on at.
 */
const CONTINUE_EVENT = 'nostr-buzz:voice-continue';
/** How long the next voice message gets to download and start before the chain gives up. */
const CONTINUE_WAIT_MS = 6000;

/** The voice message after `from` in its message list, in the order shown. */
function nextVoicePlayer(from: HTMLElement): Element | undefined {
  const players = [...(from.closest('[role="log"]')?.querySelectorAll('[data-voice-player]') ?? [])];
  const at = players.indexOf(from);
  return at >= 0 ? players[at + 1] : undefined;
}

function savedRate(): number {
  try {
    const value = Number(localStorage.getItem(RATE_KEY));
    return RATES.includes(value) ? value : 1;
  } catch {
    return 1;
  }
}

/** iOS ignores the volume property (the hardware buttons set it), and touch screens have no hover. */
function volumeAdjustable(): boolean {
  try {
    const probe = new Audio();
    probe.volume = 0.5;
    return probe.volume === 0.5 && window.matchMedia('(pointer: fine)').matches;
  } catch {
    return false;
  }
}

interface AudioPlayerProps {
  /** blob: URL; absent until the file is downloaded (`onRequestLoad` starts that). */
  src?: string;
  onRequestLoad?: () => void;
  loading?: boolean;
  /** 0..1 while downloading. */
  loadProgress?: number;
  error?: string;
  /** File name for saving; shows a save button. */
  name?: string;
  /** Seed for the placeholder shape before the real waveform is known. */
  seed?: string;
  /** The shape and length the message carries: drawn at once, and the file isn't decoded for it. */
  waveform?: Waveform;
  /** A voice message: when it plays to its end, the next voice message below it starts by itself. */
  chain?: boolean;
  className?: string;
}

/**
 * A voice-message style player: play and pause, a waveform you tap or drag to seek, time,
 * playback speed, volume and save. Works from memory (blob:) only.
 */
export function AudioPlayer({ src, onRequestLoad, loading = false, loadProgress, error, name, seed, waveform, chain = false, className }: AudioPlayerProps) {
  const root = useRef<HTMLDivElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(savedRate);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [decoded, setWave] = useState<Waveform>();
  const wave = waveform ?? decoded;
  const [wantsPlay, setWantsPlay] = useState(false);
  const [seeking, setSeeking] = useState(false);
  const [adjustable] = useState(volumeAdjustable);
  const placeholder = useMemo(() => placeholderPeaks(seed ?? src ?? 'audio'), [seed, src]);

  const total = Number.isFinite(duration) && duration > 0 ? duration : (wave?.duration ?? 0);
  const peaks = wave?.peaks ?? placeholder;
  const played = total > 0 ? Math.min(1, time / total) : 0;

  // The real waveform, once the file is in memory (unless the message brought it along).
  useEffect(() => {
    if (!src || waveform) return;
    let active = true;
    loadWaveform(src).then(
      (result) => {
        if (active) setWave(result);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [src, waveform]);

  // Smooth progress while playing.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      if (audio.current) setTime(audio.current.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // Another player started: pause this one, and it no longer waits to start by itself.
  useEffect(() => {
    const onOther = (event: Event) => {
      if ((event as CustomEvent<HTMLAudioElement>).detail === audio.current) return;
      audio.current?.pause();
      setWantsPlay(false);
    };
    window.addEventListener(PLAY_EVENT, onOther);
    return () => window.removeEventListener(PLAY_EVENT, onOther);
  }, []);

  // The voice message above ended: go on with this one, at the speed it played at.
  const handedOver = useRef(false);
  const requestLoad = useRef(onRequestLoad);
  useEffect(() => {
    requestLoad.current = onRequestLoad;
  });
  useEffect(() => {
    const element = root.current;
    if (!chain || !element) return;
    const onContinue = (event: Event) => {
      const speed = (event as CustomEvent<number>).detail;
      if (RATES.includes(speed)) setRate(speed);
      const player = audio.current;
      if (player) {
        if (RATES.includes(speed)) player.playbackRate = speed;
        player.currentTime = 0;
        void player.play().catch(() => undefined);
        return;
      }
      // Not downloaded yet: it starts as soon as it can play (see the wait below).
      handedOver.current = true;
      setWantsPlay(true);
      requestLoad.current?.();
    };
    element.addEventListener(CONTINUE_EVENT, onContinue);
    return () => element.removeEventListener(CONTINUE_EVENT, onContinue);
  }, [chain]);

  // Handed over, but the file doesn't arrive in time: it no longer starts by itself later.
  // (After a tap on play it waits as long as the download takes.)
  useEffect(() => {
    if (!wantsPlay || !handedOver.current) return;
    const timer = window.setTimeout(() => setWantsPlay(false), CONTINUE_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [wantsPlay]);

  const toggle = () => {
    handedOver.current = false;
    if (error && onRequestLoad) {
      setWantsPlay(true);
      onRequestLoad();
      return;
    }
    const element = audio.current;
    if (!src || !element) {
      if (onRequestLoad && !loading) {
        setWantsPlay(true);
        onRequestLoad();
      }
      return;
    }
    if (element.paused) void element.play().catch(() => undefined);
    else element.pause();
  };

  const seekTo = (fraction: number) => {
    const element = audio.current;
    if (!element || total <= 0) return;
    const next = Math.min(total, Math.max(0, fraction * total));
    element.currentTime = next;
    setTime(next);
  };

  const fractionAt = (clientX: number) => {
    const rect = track.current?.getBoundingClientRect();
    return rect && rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
  };

  // A finger landing on the wave may be scrolling the feed: on touch, seek on a tap or a
  // sideways drag, not as soon as it lands (the track lets vertical scrolls through).
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const onTrackDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!src) return;
    if (event.pointerType === 'touch') {
      touchStart.current = { x: event.clientX, y: event.clientY };
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    setSeeking(true);
    seekTo(fractionAt(event.clientX));
  };
  const onTrackMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    if (start) {
      const dx = Math.abs(event.clientX - start.x);
      if (dx < 6 || dx < Math.abs(event.clientY - start.y)) return;
      touchStart.current = null;
      event.currentTarget.setPointerCapture(event.pointerId);
      setSeeking(true);
      seekTo(fractionAt(event.clientX));
      return;
    }
    if (seeking) seekTo(fractionAt(event.clientX));
  };
  const onTrackUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (touchStart.current) seekTo(fractionAt(event.clientX));
    touchStart.current = null;
    setSeeking(false);
  };

  const onTrackKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const element = audio.current;
    if (!element || total <= 0) return;
    const jumps: Record<string, number> = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 30, PageDown: -30 };
    if (event.key in jumps) seekTo((element.currentTime + jumps[event.key]) / total);
    else if (event.key === 'Home') seekTo(0);
    else if (event.key === 'End') seekTo(1);
    else if (event.key === ' ' || event.key === 'Enter') toggle();
    else return;
    event.preventDefault();
  };

  const changeRate = () => {
    const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    setRate(next);
    if (audio.current) audio.current.playbackRate = next;
    try {
      localStorage.setItem(RATE_KEY, String(next));
    } catch {
      // Remembering the speed is a convenience.
    }
  };

  const changeVolume = (value: number) => {
    setVolume(value);
    setMuted(value === 0);
    if (audio.current) {
      audio.current.volume = value;
      audio.current.muted = value === 0;
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (audio.current) audio.current.muted = next;
  };

  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const busy = loading || (wantsPlay && !!src && !playing && !error);
  const iconButton =
    'flex size-8 shrink-0 items-center justify-center rounded-full opacity-75 transition hover:bg-current/10 hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&_svg]:size-4';

  return (
    <div ref={root} data-voice-player={chain ? '' : undefined} className={cn('flex w-72 max-w-full flex-col gap-1', className)}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={toggle}
          aria-label={error ? t('Try again') : playing ? t('Pause') : t('Play')}
          className="relative flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm transition-transform hover:scale-105 active:scale-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none motion-reduce:transition-none"
        >
          {error ? (
            <RotateCcw className="size-5" />
          ) : busy ? (
            loadProgress !== undefined && loading ? (
              <span className="text-[11px] font-bold tabular-nums">{Math.round(loadProgress * 100)}%</span>
            ) : (
              <Loader2 className="size-5 animate-spin" />
            )
          ) : playing ? (
            <Pause className="size-5 fill-current" />
          ) : (
            <Play className="ms-0.5 size-5 fill-current" />
          )}
        </button>

        <div
          ref={track}
          role="slider"
          tabIndex={src ? 0 : -1}
          aria-label={t('Position')}
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(time)}
          aria-valuetext={tf('{time} of {total}', { time: formatClock(time), total: formatClock(total) })}
          aria-disabled={!src}
          onPointerDown={onTrackDown}
          onPointerMove={onTrackMove}
          onPointerUp={onTrackUp}
          onPointerCancel={() => { touchStart.current = null; setSeeking(false); }}
          onKeyDown={onTrackKey}
          className={cn(
            'flex h-9 min-w-0 flex-1 touch-pan-y items-center gap-[2px] rounded-md select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            src ? 'cursor-pointer' : 'cursor-default',
          )}
        >
          {peaks.map((peak, index) => (
            <span
              key={index}
              className={cn(
                'min-w-[2px] flex-1 rounded-full transition-colors duration-150',
                (index + 0.5) / peaks.length <= played ? 'bg-current' : 'bg-current/25',
                !wave && 'opacity-70',
              )}
              style={{ height: `${Math.round(peak * 100)}%` }}
            />
          ))}
        </div>
      </div>

      <div className="flex items-center gap-1 ps-14 text-xs">
        <span className="tabular-nums opacity-75" aria-live="off">
          {error ? <span className="text-destructive">{error}</span> : `${formatClock(playing || time > 0 ? time : total)}${total > 0 && (playing || time > 0) ? ` / ${formatClock(total)}` : ''}`}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={changeRate}
          aria-label={tf('Playback speed {rate}×', { rate })}
          className="h-6 min-w-10 shrink-0 rounded-full bg-current/10 px-2 text-[11px] font-bold tabular-nums transition hover:bg-current/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {rate}×
        </button>
        {adjustable ? (
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" aria-label={t('Volume')} className={iconButton}>
                <VolumeIcon />
              </button>
            </PopoverTrigger>
            <PopoverContent side="top" className="flex w-12 flex-col items-center gap-3 px-2 py-3">
              <Slider
                orientation="vertical"
                min={0}
                max={1}
                step={0.05}
                value={[muted ? 0 : volume]}
                onValueChange={([value]) => changeVolume(value)}
                aria-label={t('Volume')}
                className="min-h-28"
              />
              <button type="button" onClick={toggleMute} aria-label={muted ? t('Unmute') : t('Mute')} className={iconButton}>
                {muted ? <VolumeX /> : <Volume2 />}
              </button>
            </PopoverContent>
          </Popover>
        ) : (
          <button type="button" onClick={toggleMute} aria-label={muted ? t('Unmute') : t('Mute')} className={iconButton}>
            <VolumeIcon />
          </button>
        )}
        {name && src && (
          <button type="button" onClick={() => saveBlobUrl(src, name)} aria-label={t('Save')} className={iconButton}>
            <Download />
          </button>
        )}
      </div>

      {src && (
        <audio
          ref={audio}
          src={src}
          preload="metadata"
          onLoadedMetadata={(event) => {
            event.currentTarget.playbackRate = rate;
            setDuration(event.currentTarget.duration);
          }}
          onDurationChange={(event) => setDuration(event.currentTarget.duration)}
          onCanPlay={(event) => {
            if (!wantsPlay) return;
            setWantsPlay(false);
            void event.currentTarget.play().catch(() => undefined);
          }}
          onPlay={(event) => {
            setPlaying(true);
            window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: event.currentTarget }));
          }}
          onPause={() => setPlaying(false)}
          onEnded={(event) => {
            setPlaying(false);
            event.currentTarget.currentTime = 0;
            setTime(0);
            // Only an ending starts the next one: a pause is the listener's own choice.
            const next = chain && root.current ? nextVoicePlayer(root.current) : undefined;
            next?.dispatchEvent(new CustomEvent(CONTINUE_EVENT, { detail: rate }));
          }}
          onTimeUpdate={(event) => {
            if (!playing) setTime(event.currentTarget.currentTime);
          }}
          className="hidden"
        />
      )}
    </div>
  );
}
