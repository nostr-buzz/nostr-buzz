import { ConnectionState, type Room } from 'livekit-client';
import { Mic, MicOff, Users } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';

import { PipButton, PipOverlay } from '@/components/calls/PipTile';
import { useFloatingTile } from '@/hooks/useFloatingTile';
import { toast } from '@/hooks/useToast';
import { mirrorSelfView } from '@/lib/calls/selfView';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { MarkedScreen } from './MarkedScreen';
import { MeetingVideo } from './MeetingTracks';
import { useMarksOn } from './screenMarks';
import type { MeetingParticipant, useMeetingMedia } from './useMeetingMedia';

type Media = ReturnType<typeof useMeetingMedia>;

interface PipProps {
  room: Room;
  media: Media;
  speaker?: MeetingParticipant;
  title: string;
  /** The connection, while it isn't plainly connected. */
  status?: string;
  leave: ReactNode;
  onExpand: () => void;
}

/** A meeting under way while the person is elsewhere in the app, in a small floating window. */
export function MeetingPip(props: PipProps) {
  const ref = useRef<HTMLDivElement>(null);
  const tile = useFloatingTile(ref);
  return (
    <div ref={ref} role="region" aria-label={props.title} onPointerDown={tile.onPointerDown} className={tile.className}>
      <MeetingPipView {...props} />
    </div>
  );
}

/**
 * What a floating meeting shows, filling its window (in the app, or over other apps):
 * a shared screen if there is one, otherwise whoever spoke last. Your own screen too,
 * while others point at it or draw on it: you are looking at the real one, without their marks.
 */
export function MeetingPipView({ room, media, speaker, status, leave, onExpand }: PipProps) {
  const [micBusy, setMicBusy] = useState(false);
  // Attaching even a paused share lets adaptive stream resume it for the small window.
  const own = useMarksOn(media.local.identity);
  const marked = media.local.screen && (own.marks.length > 0 || own.pointers.length > 0) ? media.local : undefined;
  const presenter = marked ?? media.remotes.find(person => person.screen && !person.screenPaused)
    ?? media.remotes.find(person => person.screen);
  const person = presenter ?? speaker ?? media.local;
  const video = person.camera;
  const name = marked ? t('Your shared screen') : presenter ? tf('{name}’s shared screen', { name: presenter.name }) : person.name;
  const initials = person.name.split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase();
  const micOn = media.local.micEnabled;

  async function toggleMic() {
    if (micBusy || room.state !== ConnectionState.Connected) return;
    setMicBusy(true);
    try {
      await room.localParticipant.setMicrophoneEnabled(!room.localParticipant.isMicrophoneEnabled);
    } catch {
      toast({ title: t('Could not change the microphone. Try again.'), variant: 'destructive' });
    } finally {
      setMicBusy(false);
    }
  }

  return (
    <>
      {presenter?.screen ? (
        <MarkedScreen key={presenter.identity} screen={presenter.identity} track={presenter.screen} label={name} className="bg-black" />
      ) : video ? (
        <MeetingVideo track={video} label={tf('{name} camera', { name: person.name })}
          className={cn('absolute inset-0 size-full object-cover',
            person.isLocal && mirrorSelfView(video.mediaStreamTrack) && '-scale-x-100')} />
      ) : (
        <div aria-hidden="true" className="absolute inset-0 grid place-items-center bg-stone-900 pb-16 sm:pb-10">
          <span className={cn('grid size-14 place-items-center rounded-full border border-amber-300/25 bg-stone-800 font-display text-xl font-semibold text-amber-100 sm:size-12 sm:text-lg',
            person.speaking && 'ring-2 ring-honey')}>
            {initials || <Users className="size-1/2" />}
          </span>
        </div>
      )}
      <PipOverlay
        status={status ?? <span className="inline-flex items-center gap-1"><Users aria-hidden="true" className="size-3.5" />{media.remotes.length + 1}</span>}
        name={name} expandLabel={t('Return to meeting')} onExpand={onExpand}>
        <PipButton label={micOn ? t('Mute microphone') : t('Unmute microphone')} aria-pressed={!micOn} disabled={micBusy} onClick={() => void toggleMic()}>
          {micOn ? <Mic /> : <MicOff />}
        </PipButton>
        {leave}
      </PipOverlay>
    </>
  );
}
