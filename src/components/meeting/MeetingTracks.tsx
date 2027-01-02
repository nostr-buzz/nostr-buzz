import { useCallback, useReducer, useState } from 'react';
import { LocalVideoTrack, type Track } from 'livekit-client';
import { AudioLines, Mic, MicOff, Monitor, Pin, PinOff, SwitchCamera, UserRound } from 'lucide-react';
import { SignalBars } from '@/components/calls/SignalBars';
import { Button } from '@/components/ui/button';
import { useCanFlipCamera } from '@/hooks/useCanFlipCamera';
import { weakLink } from '@/lib/calls/linkQuality';
import { mirrorSelfView } from '@/lib/calls/selfView';
import { turnCamera } from '@/lib/calls/turnCamera';
import { cn } from '@/lib/utils';
import { MarkedScreen, MarkTools, type MarkTool } from './MarkedScreen';
import { TileHand, TileReactions } from './MeetingReactions';
import type { MeetingParticipant } from './useMeetingMedia';

import { t, tf } from '@/lib/i18n';
function useTrackElement(track: Track) {
  return useCallback((element: HTMLMediaElement | null) => {
    if (!element) return;
    track.attach(element);
    return () => { track.detach(element); };
  }, [track]);
}

export function MeetingAudio({ track }: { track: Track }) {
  return <audio ref={useTrackElement(track)} hidden />;
}

export function MeetingVideo({ track, label, className, onShape }: {
  track: Track; label: string; className: string;
  /** The picture has a size, or another one. */
  onShape?: (video: HTMLVideoElement) => void;
}) {
  return <video ref={useTrackElement(track)} muted playsInline aria-label={label} className={className}
    onLoadedMetadata={onShape && (event => onShape(event.currentTarget))} onResize={onShape && (event => onShape(event.currentTarget))} />;
}

type TileProps = { person: MeetingParticipant; pinned: boolean; onPin: () => void };

function TilePin({ label, pinned, onPin }: { label: string } & Pick<TileProps, 'pinned' | 'onPin'>) {
  const action = (pinned ? t('Unpin ') : t('Pin ')) + label;
  return <Button type="button" size="icon-sm" variant="ghost" aria-label={action} title={action}
    className="relative size-8 rounded-full bg-black/65 text-white after:absolute after:top-1/2 after:left-1/2 after:hidden after:size-11 after:-translate-1/2 hover:bg-stone-700 hover:text-white focus-visible:ring-inset focus-visible:ring-white pointer-coarse:after:block"
    onClick={onPin}>
    {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
  </Button>;
}

/** On your own tile, on a phone: turns your camera around, where you see what it shows. */
function TileFlip({ track, onTurned }: { track: LocalVideoTrack; onTurned: () => void }) {
  const [turning, setTurning] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = failed ? t('This camera is unavailable') : t('Switch camera');
  const turn = async () => {
    setTurning(true);
    setFailed(false);
    try {
      await turnCamera(track);
    } catch {
      setFailed(true);
    } finally {
      setTurning(false);
      // The picture is mirrored for the front camera only.
      onTurned();
    }
  };
  return (
    <button type="button" aria-label={label} title={label} aria-busy={turning || undefined} disabled={turning} onClick={() => void turn()}
      className="absolute end-2 top-2 z-10 grid size-10 place-items-center rounded-full bg-black/55 text-white shadow-md ring-1 ring-white/20 backdrop-blur-md transition-[background-color,scale] hover:bg-black/70 active:scale-90 disabled:opacity-60 focus-visible:ring-4 focus-visible:ring-white/60 focus-visible:outline-none motion-reduce:transition-none">
      <SwitchCamera aria-hidden="true" className={cn('size-5 transition-transform duration-500 motion-reduce:transition-none', turning && 'rotate-180')} />
    </button>
  );
}

export function ParticipantTile({ person, solo, compact, pinned, onPin }: TileProps & { solo: boolean; compact: boolean }) {
  'use no memo'; // Reads the camera's direction while rendering: memoized, it would keep the first answer.
  const ownCamera = person.isLocal && person.camera instanceof LocalVideoTrack ? person.camera : undefined;
  const canFlip = useCanFlipCamera(!!ownCamera && !person.cameraPaused);
  const [, turned] = useReducer((count: number) => count + 1, 0);
  const initials = person.name.split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase();
  const label = person.isLocal && person.name !== t('You') ? tf('{name} (you)', { name: person.name }) : person.name;
  const micLabel = person.micEnabled ? (person.speaking ? t('Speaking') : t('Microphone on')) : t('Microphone off');
  const MicIcon = person.micEnabled ? (person.speaking ? AudioLines : Mic) : MicOff;
  return (
    <figure className="relative isolate flex min-h-0 min-w-0 items-center justify-center overflow-clip bg-stone-900 text-stone-50">
      {person.camera ? (
        <MeetingVideo track={person.camera} label={tf('{name} camera', { name: label })}
          className={cn('absolute inset-0 size-full object-cover', person.isLocal && mirrorSelfView(person.camera.mediaStreamTrack) && '-scale-x-100')} />
      ) : (
        <div aria-hidden="true" className={cn(
          'mb-4 grid size-14 place-items-center rounded-full border border-amber-300/25 bg-stone-800 font-display text-xl font-semibold text-amber-100 ring-8 ring-white/3 sm:size-20 sm:text-3xl',
          solo && 'size-20 text-3xl sm:size-28 sm:text-4xl',
          compact && 'mb-3 size-7 text-xs ring-0 sm:size-10 sm:text-sm',
        )}>
          {person.name === 'You' ? <UserRound className="size-1/2" /> : initials}
        </div>
      )}
      {ownCamera && canFlip && <TileFlip track={ownCamera} onTurned={turned} />}
      <TileReactions identity={person.identity} compact={compact} />
      <figcaption className={cn('absolute inset-x-0 bottom-0 flex min-w-0 items-end justify-between gap-2 bg-black/55 px-3 pt-2 pb-2 sm:px-4 sm:pb-3',
        compact && 'items-center px-2 pt-1 pb-1 sm:px-2 sm:pb-1')}>
        <span className="min-w-0 flex-1">
          <bdi className={cn('block truncate text-sm font-semibold sm:text-base', compact && 'text-xs sm:text-sm')}>{label}</bdi>
          {person.isHost && <span className={compact ? 'sr-only' : 'text-xs text-amber-200'}>{t('Host')}</span>}
          {person.cameraEnabled && (!person.camera || person.cameraPaused) && (
            <span className="block text-xs text-stone-200">{person.cameraPaused ? t('Video paused') : t('Waiting for video')}</span>
          )}
        </span>
        <TileHand identity={person.identity} compact={compact} />
        <TilePin label={label} pinned={pinned} onPin={onPin} />
        {/* Only a weak connection is worth a mark: a full set of bars on every tile would be noise. */}
        {person.quality && weakLink(person.quality) && (
          <span className={cn('grid size-8 shrink-0 place-items-center rounded-full bg-black/65', compact && 'size-6')}>
            <SignalBars quality={person.quality} side={person.isLocal ? 'local' : 'remote'} />
          </span>
        )}
        <span role="img" aria-label={micLabel} title={micLabel}
          className={cn('shrink-0 rounded-full bg-black/65 p-2', compact && 'p-1', person.speaking && person.micEnabled && 'bg-honey text-honey-foreground')}>
          <MicIcon aria-hidden="true" className="size-4" />
        </span>
      </figcaption>
    </figure>
  );
}

export function ScreenTile({ person, pinned, onPin }: TileProps) {
  const [tool, setTool] = useState<MarkTool>();
  const label = person.isLocal ? t('Your shared screen') : tf('{name}’s shared screen', { name: person.name });
  return (
    <figure className="grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto] overflow-clip bg-stone-950 text-stone-50">
      <div className="relative grid min-h-0 place-items-center">
        {person.screen && (
          <MarkedScreen screen={person.identity} track={person.screen} label={label} tool={person.screenPaused ? undefined : tool} />
        )}
        {(!person.screen || person.screenPaused) && (
          <span className="relative rounded-full bg-stone-900 px-4 py-2 text-sm">
            {person.screenPaused ? t('Screen share paused') : t('Waiting for shared screen')}
          </span>
        )}
      </div>
      <figcaption className="flex min-w-0 items-center gap-2 bg-stone-900 px-2 py-1 text-xs">
        <Monitor aria-hidden="true" className="size-4 shrink-0 text-honey" />
        <bdi className="min-w-0 flex-1 truncate">{label}</bdi>
        {person.screen && <MarkTools screen={person.identity} tool={tool} onTool={setTool} />}
        <TilePin label={label} pinned={pinned} onPin={onPin} />
      </figcaption>
    </figure>
  );
}
