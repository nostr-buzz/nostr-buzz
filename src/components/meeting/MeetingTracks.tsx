import { useCallback } from 'react';
import type { Track } from 'livekit-client';
import { AudioLines, Mic, MicOff, Monitor, Pin, PinOff, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { mirrorSelfView } from '@/lib/calls/selfView';
import { cn } from '@/lib/utils';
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

export function MeetingVideo({ track, label, className }: { track: Track; label: string; className: string }) {
  return <video ref={useTrackElement(track)} muted playsInline aria-label={label} className={className} />;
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

export function ParticipantTile({ person, solo, compact, pinned, onPin }: TileProps & { solo: boolean; compact: boolean }) {
  const initials = person.name.split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase();
  const label = person.isLocal && person.name !== t('You') ? tf('{name} (you)', { name: person.name }) : person.name;
  const micLabel = person.micEnabled ? (person.speaking ? t('Speaking') : t('Microphone on')) : t('Microphone off');
  const MicIcon = person.micEnabled ? (person.speaking ? AudioLines : Mic) : MicOff;
  return (
    <figure className="relative isolate flex min-h-0 min-w-0 items-center justify-center overflow-clip bg-linear-to-br from-stone-800 via-stone-900 to-stone-950 text-stone-50">
      {person.camera ? (
        <MeetingVideo track={person.camera} label={tf('{name} camera', { name: label })}
          className={cn('absolute inset-0 size-full object-cover', person.isLocal && mirrorSelfView(person.camera.mediaStreamTrack) && '-scale-x-100')} />
      ) : (
        <div aria-hidden="true" className={cn(
          'mb-4 grid size-14 place-items-center rounded-full border border-amber-300/25 bg-linear-to-br from-stone-700 to-amber-950 font-display text-xl font-semibold text-amber-100 ring-8 ring-white/3 sm:size-20 sm:text-3xl',
          solo && 'size-20 text-3xl sm:size-28 sm:text-4xl',
          compact && 'mb-3 size-7 text-xs ring-0 sm:size-10 sm:text-sm',
        )}>
          {person.name === 'You' ? <UserRound className="size-1/2" /> : initials}
        </div>
      )}
      <TileReactions identity={person.identity} compact={compact} />
      <figcaption className={cn('absolute inset-x-0 bottom-0 flex min-w-0 items-end justify-between gap-2 bg-linear-to-t from-black/85 to-transparent px-3 pt-6 pb-2 sm:px-4 sm:pb-3',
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
        <span role="img" aria-label={micLabel} title={micLabel}
          className={cn('shrink-0 rounded-full bg-black/65 p-2', compact && 'p-1', person.speaking && person.micEnabled && 'bg-honey text-honey-foreground')}>
          <MicIcon aria-hidden="true" className="size-4" />
        </span>
      </figcaption>
    </figure>
  );
}

export function ScreenTile({ person, pinned, onPin }: TileProps) {
  const label = person.isLocal ? t('Your shared screen') : tf('{name}’s shared screen', { name: person.name });
  return (
    <figure className="grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto] overflow-clip bg-stone-950 text-stone-50">
      <div className="relative grid min-h-0 place-items-center">
        {person.screen && (
          <MeetingVideo track={person.screen} label={label} className="absolute inset-0 size-full object-contain" />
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
        <TilePin label={label} pinned={pinned} onPin={onPin} />
      </figcaption>
    </figure>
  );
}
