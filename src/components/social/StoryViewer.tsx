import { ChevronLeft, ChevronRight, EyeOff, ImageOff, LockKeyhole, Pause, Play, Volume2, VolumeX, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import {
  type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject,
  useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from 'react';

import { RelativeTime } from '@/components/RelativeTime';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { useStoryMedia } from '@/hooks/useStories';
import { isRtl, locale, t, tf } from '@/lib/i18n';
import type { StorySlide } from '@/lib/social/stories';
import { storyFilterStyle } from '@/lib/social/stories';
import './StoryViewer.css';

interface StoryViewerProps {
  stories: StorySlide[];
  initialId: string;
  onClose: () => void;
  onSeen: (id: string) => void;
  renderActions?: (slide: StorySlide) => ReactNode;
  /** The caller has validated these persistent highlight snapshots. */
  highlight?: boolean;
}

function watchVisibility(notify: () => void) {
  document.addEventListener('visibilitychange', notify);
  return () => document.removeEventListener('visibilitychange', notify);
}

const isVisible = () => !document.hidden;

/** One alarm for the next expiry, even while playback is paused. */
function useLiveStories(stories: StorySlide[], highlight: boolean) {
  const nextExpiry = useCallback(() => {
    if (highlight) return Infinity;
    const now = Date.now() / 1000;
    return stories.reduce((next, slide) => slide.expiresAt > now ? Math.min(next, slide.expiresAt) : next, Infinity);
  }, [stories, highlight]);
  const subscribe = useCallback((notify: () => void) => {
    if (highlight) return () => {};
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const next = nextExpiry();
      if (Number.isFinite(next)) {
        timer = window.setTimeout(refresh, Math.min(2_147_483_647, Math.max(1, next * 1000 - Date.now())));
      }
      notify();
    };
    refresh();
    const unsubscribe = watchVisibility(refresh);
    return () => { window.clearTimeout(timer); unsubscribe(); };
  }, [nextExpiry, highlight]);
  const deadline = useSyncExternalStore(subscribe, nextExpiry, nextExpiry);
  return useMemo(() => highlight ? stories : stories.filter(slide => slide.expiresAt >= deadline), [stories, deadline, highlight]);
}

const unitFormat = (unit: string) => new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'short' });
const hours = unitFormat('hour');
const minutes = unitFormat('minute');
const seconds = unitFormat('second');

function RemainingLifetime({ expiresAt }: { expiresAt: number }) {
  const remaining = useCallback(() => Math.max(0, Math.ceil(expiresAt - Date.now() / 1000)), [expiresAt]);
  const subscribe = useCallback((notify: () => void) => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      notify();
      if (!document.hidden && remaining() > 0) timer = window.setTimeout(refresh, 1000);
    };
    refresh();
    const unsubscribe = watchVisibility(refresh);
    return () => { window.clearTimeout(timer); unsubscribe(); };
  }, [remaining]);
  const left = useSyncExternalStore(subscribe, remaining, remaining);
  const mins = Math.ceil(left / 60);
  const parts = [];
  if (mins >= 60) parts.push(hours.format(Math.floor(mins / 60)));
  if (left >= 60 && mins % 60) parts.push(minutes.format(mins % 60));
  if (left < 60) parts.push(seconds.format(left));
  return <span role="timer">{tf('{time} left', { time: parts.join(' ') })}</span>;
}

function Control({ label, children, onClick, disabled }: {
  label: string; children: ReactNode; onClick: () => void; disabled?: boolean;
}) {
  return <button type="button" className="story-control" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
    {children}
  </button>;
}

function currentSlide(live: StorySlide[], cursor: { id: string; order: StorySlide[] }) {
  const current = live.find(item => item.id === cursor.id);
  if (current) return current;
  const oldIndex = cursor.order.findIndex(item => item.id === cursor.id);
  if (oldIndex < 0) return live[0];
  // Multiple deletions can shift every index. Look forward in the sequence the reader saw.
  const liveById = new Map(live.map(item => [item.id, item]));
  for (const item of cursor.order.slice(oldIndex + 1)) {
    const next = liveById.get(item.id);
    if (next) return next;
  }
  const oldIds = new Set(cursor.order.map(item => item.id));
  return live.find(item => !oldIds.has(item.id));
}

export function StoryViewer({ stories, initialId, onClose, onSeen, renderActions, highlight = false }: StoryViewerProps) {
  const live = useLiveStories(stories, highlight);
  const [cursor, setCursor] = useState(() => ({ id: initialId, order: stories }));
  const slide = currentSlide(live, cursor);
  if (slide && (cursor.id !== slide.id || cursor.order !== live)) {
    setCursor({ id: slide.id, order: live });
  }
  const closed = useRef(false);
  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  }, [onClose]);
  useEffect(() => { if (!slide) close(); }, [slide, close]);

  const index = slide ? live.indexOf(slide) : -1;
  const sequence = live.filter(item => item.pubkey === slide?.pubkey);
  const sequenceIndex = slide ? sequence.indexOf(slide) : -1;
  function move(step: number) {
    const target = live[index + step];
    if (target) setCursor({ id: target.id, order: live });
    else if (step > 0) close();
  }

  const seen = useRef(new Set<string>());
  const markSeen = useCallback((item: StorySlide) => {
    if (closed.current || document.hidden || item.expiresAt * 1000 <= Date.now() || seen.current.has(item.id)) return;
    seen.current.add(item.id);
    onSeen(item.id);
  }, [onSeen]);

  const content = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const progress = useRef<HTMLProgressElement>(null);
  const sequenceProgress = useRef<HTMLProgressElement>(null);
  // Use slide units: 3.5 means halfway through the fourth slide, at any sequence length.
  function updateProgress(fraction?: number) {
    const meter = progress.current;
    if (!meter) return;
    if (fraction === undefined) meter.removeAttribute('value');
    else meter.value = fraction;
    if (sequenceProgress.current) sequenceProgress.current.value = sequenceIndex + (fraction ?? 0);
  }
  useLayoutEffect(() => {
    // A live reorder also moves the overall meter while a paused slide keeps its elapsed time.
    if (sequenceProgress.current) sequenceProgress.current.value = sequenceIndex + (progress.current?.value ?? 0);
  }, [sequenceIndex, sequence.length, slide?.id]);
  const video = useRef<HTMLVideoElement>(null);
  const visible = useSyncExternalStore(watchVisibility, isVisible, () => false);
  const [paused, setPaused] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  const [muted, setMuted] = useState(true);
  useEffect(() => {
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const change = (event: MediaQueryListEvent) => { if (event.matches) setPaused(true); };
    preference?.addEventListener('change', change);
    return () => preference?.removeEventListener('change', change);
  }, []);
  function togglePlayback() {
    // Keep a user-initiated play inside the gesture for browsers that block autoplay.
    const player = video.current;
    if (paused && visible && player) {
      // The playback effect handles rejection and exposes the Play or Retry control.
      void player.play().catch(() => {});
    }
    setPaused(!paused);
  }
  const rtl = isRtl();
  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    const target = event.target;
    // Let action menus, form controls and portalled dialogs own their shortcuts.
    if (target instanceof Element && (!content.current?.contains(target) || target.closest('.story-extra-actions'))) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      if (!event.repeat) move((event.key === 'ArrowRight') !== rtl ? 1 : -1);
    } else if (event.key === ' ' && !(event.target instanceof Element && event.target.closest('button'))) {
      event.preventDefault();
      if (!event.repeat) togglePlayback();
    }
  }

  if (!slide) return null;
  const position = tf('Story {n} of {total}', { n: sequenceIndex + 1, total: sequence.length });
  const finalSlide = index === live.length - 1;
  const Previous = rtl ? ChevronRight : ChevronLeft;
  const Next = rtl ? ChevronLeft : ChevronRight;
  // Keep the active segment legible even in a very long sequence.
  const firstSegment = Math.max(0, Math.min(sequenceIndex - 5, sequence.length - 11));
  const background = !slide.media && slide.background && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(slide.background) ? slide.background : undefined;

  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="story-overlay" />
      <Dialog.Content ref={content} className="story-viewer" aria-modal="true" onKeyDown={onKeyDown}
        onClick={event => event.stopPropagation()}
        onTouchStart={event => event.stopPropagation()}
        onInteractOutside={event => event.preventDefault()}
        onEscapeKeyDown={event => {
          // Focus can enter an action portal before Radix hands off its Escape listener.
          if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]') !== content.current) {
            event.preventDefault();
          }
        }}
        onOpenAutoFocus={event => {
          event.preventDefault();
          if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
          content.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
        }}>
        <Dialog.Title className="sr-only">{highlight ? t('Highlight') : t('Stories')}</Dialog.Title>
        <Dialog.Description className="sr-only">{t('Hold to pause. Swipe or use the arrow keys to move between stories.')}</Dialog.Description>
        <div className="story-frame" data-media={!!slide.media} style={{ backgroundColor: background }}>
          <header className="story-header">
            <div className="story-segments">
              {sequence.slice(firstSegment, firstSegment + 11).map((item, offset) => item.id === slide.id
                ? <progress key={item.id} ref={progress} max={1} value={0} aria-label={t('Slide progress')} />
                : <span key={item.id} data-complete={firstSegment + offset < sequenceIndex} />)}
            </div>
            <progress className="story-sequence-progress" ref={sequenceProgress} max={sequence.length}
              value={sequenceIndex} aria-label={t('Overall story progress')} />
            <div className="story-toolbar">
              <UserAvatar pubkey={slide.pubkey} className="size-10 shrink-0 ring-1 ring-white/30" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <span className="truncate font-semibold"><AuthorName pubkey={slide.pubkey} /></span>
                  {slide.private && <span className="shrink-0" title={t('Private')}>
                    <LockKeyhole className="size-3.5" aria-hidden="true" /><span className="sr-only">{t('Private')}</span>
                  </span>}
                </div>
                <RelativeTime seconds={slide.createdAt} interactive={false} className="text-sm text-white/80" />
              </div>
              {slide.media?.type === 'video' && <Control label={muted ? t('Unmute') : t('Mute')} onClick={() => setMuted(!muted)}>
                {muted ? <VolumeX /> : <Volume2 />}
              </Control>}
              <Control label={paused ? t('Play') : t('Pause')} onClick={togglePlayback}>{paused ? <Play /> : <Pause />}</Control>
              <Control label={t('Close')} onClick={close}><X /></Control>
            </div>
          </header>
          <StoryStage key={slide.id} slide={slide} visible={visible} paused={paused} muted={muted}
            video={video} updateProgress={updateProgress} move={move} onSeen={highlight ? undefined : markSeen}
            onPlaybackBlocked={() => setPaused(true)} />
          <footer className="story-footer">
            {renderActions && <div key={slide.id} className="story-extra-actions"
              onFocusCapture={() => setPaused(true)} onPointerDownCapture={() => setPaused(true)}>
              {renderActions(slide)}
            </div>}
            <div className="story-navigation">
              <Control label={t('Previous')} disabled={index === 0} onClick={() => move(-1)}><Previous /></Control>
              <div className="text-center">
                <div role="status" aria-atomic="true">{position}</div>
                <div className="text-white/80">{highlight ? t('Highlight') : <RemainingLifetime expiresAt={slide.expiresAt} />}</div>
              </div>
              <Control label={finalSlide ? t('Finish') : t('Next')} onClick={() => move(1)}><Next /></Control>
            </div>
          </footer>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

interface StageProps {
  slide: StorySlide;
  paused: boolean;
  visible: boolean;
  muted: boolean;
  updateProgress: (fraction?: number) => void;
  video: RefObject<HTMLVideoElement | null>;
  move: (step: number) => void;
  onSeen?: (slide: StorySlide) => void;
  onPlaybackBlocked: () => void;
}

function StoryStage(props: StageProps) {
  const { slide, move } = props;
  const [revealed, setRevealed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [held, setHeld] = useState(false);
  const press = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
  const release = useCallback(() => { press.current = null; setHeld(false); }, []);
  useEffect(() => {
    window.addEventListener('blur', release);
    const unsubscribe = watchVisibility(release);
    return () => { window.removeEventListener('blur', release); unsubscribe(); };
  }, [release]);
  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) { release(); return; }
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) return;
    press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
    event.currentTarget.setPointerCapture(event.pointerId);
    setHeld(true);
  }
  function pointerUp(event: PointerEvent<HTMLDivElement>) {
    const start = press.current;
    if (!start || start.id !== event.pointerId) return;
    release();
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    let forward: boolean;
    if (Math.abs(dx) > 48 && Math.abs(dx) > 1.5 * Math.abs(dy)) forward = dx < 0;
    else if (event.timeStamp - start.time < 300 && Math.hypot(dx, dy) < 10) {
      const rect = event.currentTarget.getBoundingClientRect();
      forward = event.clientX >= rect.left + rect.width / 2;
    } else return;
    move(forward !== isRtl() ? 1 : -1);
  }
  return <div className="story-stage" onPointerDown={pointerDown} onPointerUp={pointerUp}
    onPointerCancel={release} onLostPointerCapture={release} onContextMenu={event => event.preventDefault()}>
    {slide.warning !== undefined && !revealed
      ? <div className="story-message">
          <EyeOff aria-hidden="true" /><strong>{t('Sensitive content')}</strong>
          {slide.warning && <p dir="auto">{slide.warning}</p>}
          <button type="button" className="story-action" onClick={() => setRevealed(true)}>{t('Show story')}</button>
        </div>
      : <StoryPlayback key={attempt} {...props} paused={props.paused || held} retry={() => setAttempt(n => n + 1)} />}
  </div>;
}

function StoryPlayback({
  slide, paused, visible, muted, updateProgress, video, move, onSeen, onPlaybackBlocked, retry,
}: StageProps & { retry: () => void }) {
  const { src, error } = useStoryMedia(slide);
  const [loaded, setLoaded] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [slow, setSlow] = useState(false);
  const ready = !slide.media || (!!src && loaded === src && !error && !failed);
  const loading = !!slide.media && (!ready || waiting) && !error && !failed;
  const isVideo = slide.media?.type === 'video';
  const running = ready && visible && !paused;
  // Some mobile browsers only decode the first frame after play() is requested.
  const playVideo = isVideo && !!src && !error && !failed && visible && !paused;
  const trackSeen = !!onSeen;
  const seen = useEffectEvent(() => onSeen?.(slide));
  const reportProgress = useEffectEvent(updateProgress);
  const advance = useEffectEvent(() => { if (!document.hidden) move(1); });
  const playbackBlocked = useEffectEvent(onPlaybackBlocked);
  const elapsed = useRef(0);
  const duration = Math.min(45_000, Math.max(7000, (slide.text || slide.caption || '').length * 65));

  useEffect(() => { if (ready && visible && trackSeen) seen(); }, [ready, visible, trackSeen]);
  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => setSlow(true), 30_000);
    return () => window.clearTimeout(timer);
  }, [loading]);
  useEffect(() => {
    if (!running || isVideo) return;
    const start = performance.now();
    let frame: number;
    const tick = () => {
      const fraction = Math.min(1, (elapsed.current + performance.now() - start) / duration);
      reportProgress(fraction);
      if (fraction === 1) advance();
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); elapsed.current += performance.now() - start; };
  }, [running, isVideo, duration]);
  useEffect(() => {
    const player = video.current;
    if (!player || !playVideo) return;
    let active = true;
    void player.play().catch((reason: unknown) => {
      if (!active) return;
      if (reason instanceof DOMException && reason.name === 'NotAllowedError') playbackBlocked();
      else setFailed(true);
    });
    return () => { active = false; player.pause(); };
  }, [playVideo, src, video]);

  if (error || failed) return <div className="story-message" role="status">
    <ImageOff aria-hidden="true" /><p>{t('Could not load it.')}</p>
    <button type="button" className="story-action" onClick={retry}>{t('Try again')}</button>
  </div>;
  if (!slide.media) return <div className="story-text-scroll" tabIndex={0}>
    <p dir="auto" className="story-text">{slide.text || slide.caption}</p>
  </div>;

  const filter = storyFilterStyle(slide.filter ?? 'original');
  return <>
    {src && (isVideo
      ? <video key={src} ref={video} src={src} playsInline muted={muted} preload="auto" className="story-media" style={{ filter }}
          aria-label={slide.alt || t('Video')} onError={() => setFailed(true)}
          onLoadedData={() => setLoaded(src)} onCanPlay={() => { setLoaded(src); setWaiting(false); }}
          onWaiting={() => setWaiting(true)} onPlaying={() => setWaiting(false)}
          onPause={({ currentTarget }) => {
            if (running && !document.hidden && currentTarget.paused && !currentTarget.ended) onPlaybackBlocked();
          }}
          onTimeUpdate={({ currentTarget: { currentTime, duration } }) =>
            updateProgress(Number.isFinite(duration) && duration > 0 ? currentTime / duration : undefined)}
          onEnded={() => { if (running && !document.hidden) move(1); }} />
      : <img key={src} src={src} alt={slide.alt || t('Photo')} className="story-media" draggable={false} style={{ filter }}
          onLoad={() => setLoaded(src)} onError={() => setFailed(true)} />)}
    {loading && <div className="story-message story-loading" role="status">
      <span className="story-loading-bar" aria-hidden="true" />{t('Loading')}
      {slow && <button type="button" className="story-action" onClick={retry}>{t('Try again')}</button>}
    </div>}
    {ready && slide.caption && <div className="story-caption" tabIndex={0}><p dir="auto">{slide.caption}</p></div>}
  </>;
}
