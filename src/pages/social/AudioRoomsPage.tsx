import { useSeoMeta } from '@unhead/react';
import { AudioLines, Loader2, Mic, Plus } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { HeaderAction } from '@/components/HeaderAction';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useAudioRooms } from '@/hooks/useAudioRooms';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { joinAudioRoom, useAudioRoom } from '@/lib/audioRoomSession';
import { type AudioRoomListing, audioRoomPath } from '@/lib/audioRooms';
import { displayName } from '@/lib/format';
import { t } from '@/lib/i18n';
import { createMeeting, meetingError, roomSlug } from '@/lib/meetings/api';

/** A room link from its name, with a random end so two rooms never share one. */
function newSlug(title: string) {
  const tail = Array.from(crypto.getRandomValues(new Uint8Array(3)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const base = Array.from(roomSlug(title)).slice(0, 40).join('').replace(/-+$/, '');
  return base ? `${base}-${tail}` : `room-${tail}`;
}

/** Live audio rooms: the host and the people they invite speak, everyone else listens. */
export function AudioRoomsPage() {
  const { user } = useCurrentUser();
  const rooms = useAudioRooms();
  const current = useAudioRoom();
  const [starting, setStarting] = useState(false);
  useSeoMeta({ title: t('Audio rooms · nostr.buzz'), description: t('Live audio rooms on Nostr.') });
  const here = current.phase === 'live' ? current.slug : undefined;

  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Audio rooms')}</h1>
          {user && <HeaderAction icon={Plus} label={t('Start a room')} onClick={() => setStarting(true)} />}
        </div>
      </SocialHeader>

      {rooms.data ? (
        rooms.data.length ? (
          <ul className="divide-y border-b">
            {rooms.data.map((room) => <RoomLine key={room.host + room.slug} room={room} here={room.slug === here} />)}
          </ul>
        ) : (
          <FeedEmpty>
            <p>{t('No rooms are open right now.')}</p>
            {user && <Button variant="outline" className="mt-4 rounded-full" onClick={() => setStarting(true)}><Mic aria-hidden="true" /> {t('Start a room')}</Button>}
          </FeedEmpty>
        )
      ) : rooms.isError ? <FeedEmpty>{t("Couldn't load rooms.")}</FeedEmpty> : (
        <div role="group" aria-busy="true" aria-label={t('Loading rooms')} className="divide-y motion-reduce:[&_*]:animate-none">
          {[0, 1, 2].map((index) => (
            <div key={index} aria-hidden="true" className="flex items-center gap-4 px-4 py-4 sm:px-6">
              <Skeleton className="size-12 rounded-full" />
              <div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/3" /></div>
            </div>
          ))}
        </div>
      )}
      {starting && <StartRoomDialog onOpenChange={setStarting} />}
    </>
  );
}

function RoomLine({ room, here }: { room: AudioRoomListing; here: boolean }) {
  return (
    <li>
      <Link to={audioRoomPath(room.slug)} className="flex items-center gap-4 px-4 py-4 outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-6">
        <span className="relative shrink-0">
          <UserAvatar pubkey={room.host} className="size-12" />
          <span className="absolute -end-1 -bottom-1 grid size-6 place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-card">
            <AudioLines aria-hidden="true" className="size-3.5" />
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate font-semibold">{room.title}</span>
          <AuthorName pubkey={room.host} className="block truncate text-sm text-muted-foreground" />
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-red-600/10 px-2.5 py-1 text-xs font-semibold text-red-700 dark:text-red-300">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{here ? t("You're here") : t('Live')}
        </span>
      </Link>
    </li>
  );
}

function StartRoomDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const { user, metadata } = useCurrentUser();
  const { settings: { noiseRemoval } } = useChatSettings();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const titleId = useId();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const name = title.trim();
    if (!user || !name || busy) return;
    setBusy(true);
    setError('');
    try {
      const info = await createMeeting(newSlug(name), name, '', user, AbortSignal.timeout(20_000), false, true);
      void joinAudioRoom({ slug: info.slug, title: info.title, name: displayName(user.pubkey, metadata).slice(0, 60), author: user, host: true, noiseRemoval });
      onOpenChange(false);
      void navigate(audioRoomPath(info.slug));
    } catch (reason) {
      setError(meetingError(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !busy && onOpenChange(open)}>
      <DialogContent>
        <form onSubmit={(event) => void submit(event)} className="contents">
          <DialogHeader>
            <DialogTitle>{t('Start a room')}</DialogTitle>
            <DialogDescription>{t('You speak, others listen. Invite them on stage when they raise a hand.')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2">
            <Label htmlFor={titleId}>{t('Topic')}</Label>
            <Input id={titleId} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required dir="auto"
              disabled={busy} placeholder={t('What do you want to talk about?')} className="h-11" />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!title.trim() || busy}>
              {busy ? <Loader2 className="motion-safe:animate-spin" /> : <Mic aria-hidden="true" />} {t('Start')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
