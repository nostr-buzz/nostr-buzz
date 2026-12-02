import { useCallback } from 'react';
import type { Track } from 'livekit-client';
import { AudioLines, Mic, MicOff, Monitor, UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { MeetingParticipant } from './useMeetingMedia';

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

function MeetingVideo({ track, label, className }: { track: Track; label: string; className: string }) {
  return <video ref={useTrackElement(track)} muted playsInline aria-label={label} className={className} />;
}

export function ParticipantTile({ person, solo }: { person: MeetingParticipant; solo: boolean }) {
  const initials = person.name.split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase();
  const label = person.isLocal && person.name !== 'You' ? `${person.name} (you)` : person.name;
  const micLabel = person.micEnabled ? (person.speaking ? 'Speaking' : 'Microphone on') : 'Microphone off';
  const MicIcon = person.micEnabled ? (person.speaking ? AudioLines : Mic) : MicOff;
  return (
    <figure className={cn(
      'relative isolate flex aspect-video min-w-0 items-center justify-center overflow-hidden rounded-xl border-2 border-stone-700 bg-linear-to-br from-stone-800 via-stone-900 to-stone-950 text-stone-50',
      solo && 'min-h-56 sm:min-h-72', person.speaking && 'border-honey',
    )}>
      {person.camera ? (
        <MeetingVideo track={person.camera} label={`${label} camera`}
          className={cn('absolute inset-0 size-full object-cover', person.isLocal && '-scale-x-100')} />
      ) : (
        <div aria-hidden="true" className={cn(
          'mb-4 grid size-14 place-items-center rounded-full border border-amber-300/25 bg-linear-to-br from-stone-700 to-amber-950 font-display text-xl font-semibold text-amber-100 ring-8 ring-white/3 sm:size-20 sm:text-3xl',
          solo && 'size-20 text-3xl sm:size-28 sm:text-4xl',
        )}>
          {person.name === 'You' ? <UserRound className="size-1/2" /> : initials}
        </div>
      )}
      <figcaption className="absolute inset-x-0 bottom-0 flex min-w-0 items-end justify-between gap-2 bg-linear-to-t from-black/85 to-transparent px-3 pt-6 pb-2 sm:px-4 sm:pb-3">
        <span className="min-w-0">
          <bdi className="block truncate text-sm font-semibold sm:text-base">{label}</bdi>
          {person.isHost && <span className="text-xs text-amber-200">Host</span>}
          {person.cameraEnabled && (!person.camera || person.cameraPaused) && (
            <span className="block text-xs text-stone-200">{person.cameraPaused ? 'Video paused' : 'Waiting for video'}</span>
          )}
        </span>
        <span role="img" aria-label={micLabel} title={micLabel}
          className={cn('shrink-0 rounded-full bg-black/65 p-2', person.speaking && person.micEnabled && 'text-honey')}>
          <MicIcon aria-hidden="true" className="size-4" />
        </span>
      </figcaption>
    </figure>
  );
}

export function ScreenTile({ person }: { person: MeetingParticipant }) {
  const label = person.isLocal ? 'Your shared screen' : `${person.name}’s shared screen`;
  return (
    <figure className="overflow-hidden rounded-xl border border-stone-700 bg-stone-950 text-stone-50">
      <div className="relative grid aspect-video max-h-[62dvh] place-items-center">
        {person.screen && (
          <MeetingVideo track={person.screen} label={label} className="absolute inset-0 size-full object-contain" />
        )}
        {(!person.screen || person.screenPaused) && (
          <span className="relative rounded-full bg-stone-900 px-4 py-2 text-sm">
            {person.screenPaused ? 'Screen share paused' : 'Waiting for shared screen'}
          </span>
        )}
      </div>
      <figcaption className="flex items-center gap-2 border-t border-stone-800 bg-stone-900 px-4 py-2 text-sm">
        <Monitor aria-hidden="true" className="size-4 shrink-0 text-honey" />
        <bdi className="truncate">{label}</bdi>
      </figcaption>
    </figure>
  );
}
