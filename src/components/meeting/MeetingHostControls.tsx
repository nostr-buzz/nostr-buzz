import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LockKeyhole, MicOff, ShieldCheck, UserMinus } from 'lucide-react';
import type { Room } from 'livekit-client';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { meetingError, moderateMeeting, type MeetingAction, type MeetingAuthor } from '@/lib/meetings/api';
import { useMeetingMedia } from './useMeetingMedia';

import { t, tf } from '@/lib/i18n';
type Props = { room: Room; slug: string; owner: MeetingAuthor; observer: MeetingAuthor; waitingRoom: boolean };

export function MeetingHostControls({ room, slug, owner, observer, waitingRoom }: Props) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState('');
  const operation = useRef<AbortController | null>(null);
  const cache = useQueryClient();
  const key = ['meeting-moderation', slug, observer.pubkey];
  const queue = useQuery({
    queryKey: key, queryFn: ({ signal }) => moderateMeeting(slug, { action: 'list' }, observer, signal),
    enabled: open || waitingRoom, gcTime: 0, refetchInterval: 6000, retry: false,
  });
  const { remotes } = useMeetingMedia(room);
  const waiting = queue.data?.waiting ?? [];
  useEffect(() => () => operation.current?.abort(), []);

  async function act(action: MeetingAction) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setError('');
    try {
      const result = await moderateMeeting(slug, action, owner, controller.signal);
      await cache.cancelQueries({ queryKey: key });
      if (!controller.signal.aborted) {
        cache.setQueryData(key, result);
        setConfirmRemove('');
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(meetingError(reason));
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <Dialog open={open} onOpenChange={value => { setOpen(value); setConfirmRemove(''); setError(''); }}>
    <DialogTrigger asChild><Button type="button" variant="outline" className="relative h-11 max-sm:w-11 max-sm:has-[>svg]:px-0">
      <ShieldCheck /><span className="max-sm:sr-only">{t('Manage room')}</span>
      {waiting.length > 0 && <span aria-label={tf('{n} waiting', { n: waiting.length })} className="rounded bg-primary px-1.5 text-primary-foreground max-sm:absolute max-sm:-end-1.5 max-sm:-top-1.5 max-sm:text-xs">{waiting.length}</span>}
    </Button></DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>{t('Manage room')}</DialogTitle><DialogDescription>{t('Control who can enter and manage participants.')}</DialogDescription></DialogHeader>
      <DialogBody className="space-y-5">
        <div className="flex items-center justify-between gap-4"><div>
          <label className="inline-flex items-center gap-2 font-medium" htmlFor="lock-meeting"><LockKeyhole className="size-4" />{t('Lock meeting')}</label>
          <p className="text-sm text-muted-foreground">{t('Pause new entries while everyone in the room stays connected.')}</p>
        </div>
        <Switch id="lock-meeting" checked={queue.data?.locked ?? false} disabled={busy || !queue.data}
          onCheckedChange={value => void act({ action: value ? 'lock' : 'unlock' })} /></div>
        {queue.isError && <div role="alert" className="text-sm">{meetingError(queue.error)} <Button size="sm" variant="outline" onClick={() => void queue.refetch()}>{t('Retry')}</Button></div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {waitingRoom && <section className="space-y-2">
          <h3 className="font-semibold">{t('Waiting room')}</h3>
          {waiting.map(person => <div key={person.ticket} className="flex flex-wrap items-center gap-2 border-b pb-2">
            <bdi className="min-w-16 flex-1 wrap-anywhere">{person.name}</bdi>
            <Button size="sm" disabled={busy || queue.data?.locked} onClick={() => void act({ action: 'approve', ticket: person.ticket })}>{t('Admit')}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void act({ action: 'deny', ticket: person.ticket })}>{t('Decline')}</Button>
          </div>)}
          {!waiting.length && queue.isSuccess && <p className="text-sm text-muted-foreground">{t('No one is waiting.')}</p>}
        </section>}
        <section className="space-y-2"><h3 className="font-semibold">{t('Participants')}</h3>
          {!remotes.length && <p className="text-sm text-muted-foreground">{t('You’re the only person in the meeting.')}</p>}
          {remotes.map(person => <div key={person.identity} className="space-y-2 border-b pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <bdi className="min-w-16 flex-1 wrap-anywhere">{person.name}</bdi>
              {!person.isHost && <>
                <Button size="sm" variant="outline" disabled={busy || !person.micEnabled}
                  aria-label={tf('Mute {name}', { name: person.name })} onClick={() => void act({ action: 'mute', identity: person.identity })}><MicOff />{person.micEnabled ? t('Mute') : t('Muted')}</Button>
                <Button size="sm" variant="ghost" disabled={busy} aria-label={tf('Remove {name}', { name: person.name })}
                  onClick={() => setConfirmRemove(person.identity)}><UserMinus /></Button>
              </>}
            </div>
            {confirmRemove === person.identity && <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted p-2">
              <span className="flex-1 text-sm">{t('Remove')}{' '}<bdi>{person.name}</bdi>{' '}{t('from the meeting?')}</span>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirmRemove('')}>{t('Cancel')}</Button>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => void act({ action: 'remove', identity: person.identity })}>{t('Remove')}</Button>
            </div>}
          </div>)}
        </section>
      </DialogBody>
    </DialogContent>
  </Dialog>;
}
