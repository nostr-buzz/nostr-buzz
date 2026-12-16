import { useEffect, useId, useState, type FormEvent } from 'react';
import type { Room } from 'livekit-client';
import { DoorOpen, Hand, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ToastAction } from '@/components/ui/toast';
import { toast } from '@/hooks/useToast';
import { hasHostRole } from '@/lib/meetings/api';
import { cn } from '@/lib/utils';
import { MAIN_ROOM, MAX_ROOMS, NOTE_LENGTH, noteText, roomOf, type BreakoutPlan, type BreakoutRooms } from './useBreakoutRooms';
import type { MeetingParticipant } from './useMeetingMedia';

import { t, tf } from '@/lib/i18n';

const roomName = (room: number) => room === MAIN_ROOM ? t('Main room') : tf('Room {n}', { n: room + 1 });

function TimeLeft({ ends }: { ends: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.ceil((ends - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [ends]);
  return <span dir="ltr" className="tabular-nums">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>;
}

const field = 'h-11 w-full rounded-lg border bg-background px-2 text-base text-foreground focus-visible:outline-2 focus-visible:outline-ring';

function Setup({ rooms, everyone, blocked }: { rooms: BreakoutRooms; everyone: MeetingParticipant[]; blocked: boolean }) {
  const guests = everyone.filter(person => !person.isHost).length;
  const id = useId();
  const [count, setCount] = useState(() => Math.min(MAX_ROOMS, Math.max(2, Math.round(guests / 3))));
  const [minutes, setMinutes] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function open() {
    setPending(true);
    setError('');
    const opened = await rooms.open(count, minutes || undefined);
    setPending(false);
    if (!opened) setError(t('Couldn’t reach everyone. Try again.'));
  }
  return <>
    <DialogBody className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-rooms`}>{t('Rooms')}</Label>
          <select id={`${id}-rooms`} className={field} value={count} onChange={event => setCount(Number(event.target.value))}>
            {Array.from({ length: MAX_ROOMS - 1 }, (_, index) => index + 2).map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-time`}>{t('Duration')}</Label>
          <select id={`${id}-time`} className={field} value={minutes} onChange={event => setMinutes(Number(event.target.value))}>
            <option value={0}>{t('No limit')}</option>
            {[5, 10, 15, 30, 45].map(n => <option key={n} value={n}>{tf('{n} min', { n })}</option>)}
          </select>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{t('People are split at random. Hosts stay in the main room and can move anyone.')}</p>
      {blocked && <p role="status" className="text-sm font-medium">{t('Stop recording to open rooms.')}</p>}
      {guests === 0 && <p role="status" className="text-sm font-medium">{t('Nobody to split yet.')}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </DialogBody>
    <DialogFooter>
      <Button type="button" className="h-11" disabled={blocked || pending || guests === 0} onClick={() => void open()}>
        <DoorOpen /> {t('Open rooms')}
      </Button>
    </DialogFooter>
  </>;
}

function Manage({ rooms, plan, room, everyone }: { rooms: BreakoutRooms; plan: BreakoutPlan; room: Room; everyone: MeetingParticipant[] }) {
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState<'idle' | 'sent' | 'failed'>('idle');
  const id = useId();
  const me = room.localParticipant.identity;
  const mine = roomOf(plan, me);
  const groups = [MAIN_ROOM, ...Array.from({ length: plan.rooms }, (_, index) => index)];
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const sent = await rooms.note(draft);
    setStatus(sent ? 'sent' : 'failed');
    if (sent) setDraft('');
  }
  return <>
    <DialogBody className="max-h-[60dvh] space-y-4 overflow-y-auto">
      {plan.ends && <p className="text-sm text-muted-foreground">{t('Rooms close in')} <TimeLeft ends={plan.ends} /></p>}
      {groups.map(group => {
        const members = everyone.filter(person => roomOf(plan, person.identity) === group);
        return (
          <section key={group} aria-labelledby={`${id}-${group}`} className={cn('space-y-2 rounded-lg border p-3', group === mine && 'border-primary')}>
            <div className="flex items-center justify-between gap-2">
              <h3 id={`${id}-${group}`} className="font-semibold">{roomName(group)} <span className="font-normal text-muted-foreground tabular-nums">({members.length})</span></h3>
              {group !== mine && (
                <Button type="button" variant="outline" size="sm" className="h-9" onClick={() => void rooms.move(me, group)}>{t('Join')}</Button>
              )}
            </div>
            {members.length === 0 && <p className="text-sm text-muted-foreground">{t('Nobody here.')}</p>}
            <ul className="space-y-2">
              {members.map(person => (
                <li key={person.identity} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate"><bdi>{person.isLocal ? tf('{name} (you)', { name: person.name }) : person.name}</bdi></span>
                  <select aria-label={tf('Room for {name}', { name: person.name })} className={cn(field, 'w-36 shrink-0')}
                    value={group} onChange={event => void rooms.move(person.identity, Number(event.target.value))}>
                    {groups.map(choice => <option key={choice} value={choice}>{roomName(choice)}</option>)}
                  </select>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <form onSubmit={send} className="space-y-1.5">
        <Label htmlFor={`${id}-note`}>{t('Message every room')}</Label>
        <div className="flex gap-2">
          <Input id={`${id}-note`} value={draft} maxLength={NOTE_LENGTH} dir="auto" className="h-11"
            onChange={event => { setDraft(event.target.value); setStatus('idle'); }} />
          <Button type="submit" size="icon" className="size-11 shrink-0" aria-label={t('Send')} disabled={!noteText(draft)}><Send /></Button>
        </div>
        {status !== 'idle' && <p role="status" className="text-sm text-muted-foreground">{status === 'sent' ? t('Sent') : t('Couldn’t reach everyone. Try again.')}</p>}
      </form>
    </DialogBody>
    <DialogFooter>
      <Button type="button" variant="destructive" className="h-11" onClick={() => void rooms.close()}>{t('Close rooms')}</Button>
    </DialogFooter>
  </>;
}

/** A host's Breakout rooms button in the meeting's header. */
export function BreakoutButton({ rooms, plan, room, everyone, blocked }: {
  rooms: BreakoutRooms; plan: BreakoutPlan; room: Room; everyone: MeetingParticipant[];
  /** While the meeting is recorded: a recording sees everyone, so rooms wait. */
  blocked: boolean;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className={cn('relative h-11 rounded-xl max-sm:w-11 max-sm:has-[>svg]:px-0', plan.rooms > 0 && 'border-primary')}>
          <DoorOpen /><span className="max-sm:sr-only">{t('Breakout rooms')}</span>
          {plan.rooms > 0 && <span className="rounded bg-primary px-1.5 text-primary-foreground tabular-nums max-sm:absolute max-sm:-end-1.5 max-sm:-top-1.5 max-sm:text-xs">{plan.rooms}</span>}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Breakout rooms')}</DialogTitle>
          <DialogDescription>{t('Each room sees and hears only itself. Chat stays in the room.')}</DialogDescription>
        </DialogHeader>
        {plan.rooms
          ? <Manage rooms={rooms} plan={plan} room={room} everyone={everyone} />
          : <Setup rooms={rooms} everyone={everyone} blocked={blocked} />}
      </DialogContent>
    </Dialog>
  );
}

/** On the stage while rooms are open: which room this is, the time left, and a way to call the host. */
export function BreakoutBadge({ rooms, plan, room }: { rooms: BreakoutRooms; plan: BreakoutPlan; room: Room }) {
  const [asked, setAsked] = useState(false);
  if (!plan.rooms) return null;
  const mine = roomOf(plan, room.localParticipant.identity);
  const canAsk = mine !== MAIN_ROOM && !hasHostRole(room.localParticipant.metadata);
  return (
    <div className="absolute top-2 left-1/2 z-10 flex max-w-[60%] -translate-x-1/2 items-center gap-1 rounded-full bg-black/70 py-1 ps-3 pe-1 text-xs font-semibold text-white shadow-sm backdrop-blur-sm">
      <p role="status" className="flex min-w-0 items-center gap-1.5 py-1 pe-2">
        <DoorOpen aria-hidden="true" className="size-4 shrink-0" />
        <span className="truncate">{roomName(mine)}</span>
        {plan.ends && <span aria-hidden="true">·</span>}
        {plan.ends && <TimeLeft ends={plan.ends} />}
      </p>
      {canAsk && (
        <Button type="button" size="sm" variant="secondary" disabled={asked} className="h-8 shrink-0 rounded-full px-3 text-xs"
          onClick={() => void rooms.help().then(sent => {
            setAsked(sent);
            toast({ title: sent ? t('The host was asked to come.') : t('No host is here to ask.') });
            if (sent) window.setTimeout(() => setAsked(false), 30_000);
          })}>
          <Hand /> {t('Ask for help')}
        </Button>
      )}
    </div>
  );
}

/** Toasts for moves, closing, the host's messages and, for hosts, calls for help. */
export function BreakoutNotices({ rooms }: { rooms: BreakoutRooms }) {
  useEffect(() => rooms.watch(event => {
    switch (event.type) {
      case 'moved':
        toast({ title: event.room === MAIN_ROOM ? t('You are in the main room') : tf('You are in {room}', { room: roomName(event.room) }) });
        break;
      case 'closed':
        toast({ title: t('Breakout rooms closed. Everyone is back.') });
        break;
      case 'note':
        toast({ title: tf('{name} to every room', { name: event.from }), description: event.text });
        break;
      case 'help':
        toast({
          title: tf('{name} asks for help', { name: event.from.name }), description: roomName(event.room),
          action: <ToastAction altText={t('Join')} onClick={() => void rooms.move(rooms.room.localParticipant.identity, event.room)}>{t('Join')}</ToastAction>,
        });
        break;
    }
  }), [rooms]);
  return null;
}
