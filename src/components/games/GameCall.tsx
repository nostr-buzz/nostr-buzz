import { ConnectionState } from 'livekit-client';
import { Loader2, Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { MeetingAudio, MeetingVideo } from '@/components/meeting/MeetingTracks';
import { Button } from '@/components/ui/button';
import { callPeople, type GameCallMedia, type GameCallState, switchDevice } from '@/hooks/useGameCall';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** What the others say. Kept apart from the pictures, so it plays whatever is on screen. */
export function GameCallSound({ media }: { media: GameCallMedia }) {
  return <>{media?.audio.map((voice) => <MeetingAudio key={voice.sid} track={voice.track} />)}</>;
}

const ROUND = 'size-9 rounded-full';

/** The table's call, at the top of the game chat: who is in it, their pictures, and its switches. */
export function GameCallPanel({ call, media, players, me }: {
  call: GameCallState;
  media: GameCallMedia;
  players: readonly string[];
  me: string;
}) {
  const { room, invite } = call;
  if (!room || !media) {
    if (!invite) return null;
    return (
      <div className="flex shrink-0 items-center gap-2 border-b bg-emerald-500/10 py-2 ps-4 pe-2" role="status">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-emerald-600 text-white motion-safe:animate-pulse" aria-hidden="true">
          <Phone className="size-4" />
        </span>
        <p className="min-w-0 flex-1 truncate text-sm font-medium">{t('Call in progress')}</p>
        <Button size="sm" className="rounded-full bg-emerald-600 text-white hover:bg-emerald-700" disabled={!call.able || call.busy} onClick={() => void call.join()}>
          {call.busy && <Loader2 className="animate-spin" />} {t('Join')}
        </Button>
      </div>
    );
  }
  const people = callPeople(media, players, me);
  const pictures = people.some(({ person }) => person.camera);
  const { micEnabled, cameraEnabled } = media.local;
  const micLabel = micEnabled ? t('Mute microphone') : t('Unmute microphone');
  const cameraLabel = cameraEnabled ? t('Turn camera off') : t('Turn camera on');
  return (
    <div className="shrink-0 space-y-2 border-b bg-background/60 p-2">
      <ul className={cn('grid gap-2', pictures ? 'grid-cols-2' : 'grid-cols-4')} aria-label={t('Call in progress')}>
        {people.map(({ pubkey, person }) => (
          <li key={pubkey} className={cn('relative overflow-hidden rounded-xl bg-stone-900 ring-2 ring-transparent transition-shadow motion-reduce:transition-none',
            pictures ? 'aspect-4/3' : 'aspect-square', person.speaking && person.micEnabled && 'ring-emerald-500')}>
            {person.camera ? (
              <MeetingVideo track={person.camera} label={t('Video call')} className={cn('absolute inset-0 size-full object-cover', person.isLocal && '-scale-x-100')} />
            ) : (
              <span className="absolute inset-0 grid place-items-center"><UserAvatar pubkey={pubkey} className="size-10" /></span>
            )}
            {!person.micEnabled && (
              <span className="absolute end-1 bottom-1 grid size-5 place-items-center rounded-full bg-black/70 text-white" aria-hidden="true"><MicOff className="size-3" /></span>
            )}
            <span className="sr-only">
              <AuthorName pubkey={pubkey} />: {person.micEnabled ? (person.speaking ? t('Speaking') : t('Microphone on')) : t('Microphone off')}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-center gap-2">
        {media.connection !== ConnectionState.Connected && <span className="me-auto ps-2 text-xs text-muted-foreground" role="status">{t('Reconnecting')}</span>}
        <Button variant={micEnabled ? 'secondary' : 'outline'} size="icon" className={ROUND} aria-pressed={!micEnabled} aria-label={micLabel} title={micLabel}
          onClick={() => void switchDevice(room, 'microphone', !micEnabled)}>
          {micEnabled ? <Mic /> : <MicOff />}
        </Button>
        <Button variant={cameraEnabled ? 'secondary' : 'outline'} size="icon" className={ROUND} aria-pressed={cameraEnabled} aria-label={cameraLabel} title={cameraLabel}
          onClick={() => void switchDevice(room, 'camera', !cameraEnabled)}>
          {cameraEnabled ? <Video /> : <VideoOff />}
        </Button>
        <Button variant="destructive" size="icon" className={ROUND} aria-label={t('Hang up')} title={t('Hang up')} onClick={call.leave}>
          <PhoneOff />
        </Button>
      </div>
    </div>
  );
}
