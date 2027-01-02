import { PhoneMissed, X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { groupRing, type RingAnswer, ringAgain, subscribeGroupCall } from '@/lib/calls/groupCall';
import { t, tf } from '@/lib/i18n';
import { startRinging } from '@/lib/sounds';
import { cn } from '@/lib/utils';

const WORDS: Record<RingAnswer, string> = {
  calling: 'Calling…', ringing: 'Ringing…', joined: 'Joined', declined: 'Declined', busy: 'Busy', silent: 'No answer',
};
const SHOWN = 4;

/** Over the stage of a group's call, for the one who called: who is ringing, and who never answered. */
export function GroupRinging({ room, alone }: { room: string; alone: boolean }) {
  const ring = useSyncExternalStore(subscribeGroupCall, groupRing);
  const [hidden, setHidden] = useState('');
  const people = ring?.room === room ? Object.entries(ring.people) : [];
  const calling = people.filter(([, { answer }]) => answer === 'calling' || answer === 'ringing').length;
  // Like any call, it sounds until the first person is there.
  const sounding = alone && calling > 0;
  useEffect(() => (sounding ? startRinging('outgoing') : undefined), [sounding]);

  const left = people.filter(([, { answer }]) => answer !== 'joined');
  // Closed until someone else is called.
  const id = left.map(([, { callId }]) => callId).join();
  if (left.length === 0 || hidden === id) return null;
  const silent = left.filter(([, { answer }]) => answer === 'silent').length;
  // Everyone has said something: no more to wait for.
  const over = calling === 0;
  const same = left.every(([, { answer }]) => answer === left[0][1].answer);
  const title = !over ? calling === 1 ? t('Calling 1 person…') : tf('Calling {n} people…', { n: calling }) : t(same ? WORDS[left[0][1].answer] : 'No answer');
  return (
    <section aria-label={t('Group call')} className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b bg-accent/50 px-4 py-2">
      <ul className="flex min-w-0 items-center gap-2">
        {left.slice(0, SHOWN).map(([pubkey, { answer }]) => {
          const waiting = answer === 'calling' || answer === 'ringing';
          const Mark = waiting ? undefined : answer === 'silent' ? PhoneMissed : X;
          return (
            <li key={pubkey} className="relative shrink-0">
              <UserAvatar pubkey={pubkey} className={cn('size-9', waiting ? 'motion-safe:animate-pulse' : 'opacity-60')} />
              {Mark && <Mark aria-hidden="true" className="absolute -end-1 -bottom-1 size-4 rounded-full bg-background p-0.5 text-destructive" />}
              <span className="sr-only"><AuthorName pubkey={pubkey} />: {t(WORDS[answer])}</span>
            </li>
          );
        })}
        {left.length > SHOWN && <li className="text-sm text-muted-foreground tabular-nums">+{left.length - SHOWN}</li>}
      </ul>
      <p role="status" className="min-w-0 flex-1 truncate text-sm font-medium">{title}</p>
      {over && (
        <div className="flex shrink-0 items-center gap-1">
          {silent > 0 && <Button type="button" size="sm" variant="outline" className="rounded-full" onClick={ringAgain}>{t('Ring again')}</Button>}
          <Button type="button" size="icon" variant="ghost" className="rounded-full" aria-label={t('Close')} onClick={() => setHidden(id)}><X /></Button>
        </div>
      )}
    </section>
  );
}
