import { ConnectionState, type Room } from 'livekit-client';
import { Mic, MicOff, Users } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';

import { PipButton, PipOverlay } from '@/components/calls/PipTile';
import { useFloatingTile } from '@/hooks/useFloatingTile';
import { toast } from '@/hooks/useToast';
import { mirrorSelfView } from '@/lib/calls/selfView';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { MeetingVideo } from './MeetingTracks';
import type { useMeetingMedia } from './useMeetingMedia';

type Media = ReturnType<typeof useMeetingMedia>;

interface PipProps {
  room: Room;
  media: Media;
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
 * a shared screen if there is one, otherwise whoever spoke last.
 */
export function MeetingPipView({ room, media, status, leave, onExpand }: PipProps) {
  const [micBusy, setMicBusy] = useState(false);
  // Whoever spoke last stays on screen until someone else talks.
  const [lastSpeaker, setLastSpeaker] = useState<string>();
  const speaking = media.remotes.find(person => person.speaking)?.identity;
  if (speaking && speaking !== lastSpeaker) setLastSpeaker(speaking);

  const presenter = media.remotes.find(person => person.screen && !person.screenPaused);
  const person = presenter
    ?? media.remotes.find(remote => remote.identity === lastSpeaker)
    ?? media.remotes.find(remote => remote.camera)
    ?? media.remotes[0]
    ?? media.local;
  const video = presenter?.screen ?? person.camera;
  const name = presenter ? tf('{name}’s shared screen', { name: presenter.name }) : person.name;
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
      {video ? (
        <MeetingVideo track={video} label={presenter ? name : tf('{name} camera', { name: person.name })}
          className={cn('absolute inset-0 size-full', presenter ? 'bg-black object-contain' : 'object-cover',
            !presenter && person.isLocal && mirrorSelfView(video.mediaStreamTrack) && '-scale-x-100')} />
      ) : (
        <div aria-hidden="true" className="absolute inset-0 grid place-items-center bg-gradient-to-br from-stone-800 via-stone-900 to-amber-950 pb-16 sm:pb-10">
          <span className={cn('grid size-14 place-items-center rounded-full border border-amber-300/25 bg-gradient-to-br from-stone-700 to-amber-950 font-display text-xl font-semibold text-amber-100 sm:size-12 sm:text-lg',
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
