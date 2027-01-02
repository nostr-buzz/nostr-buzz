import { PhoneMissed, X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { groupRing, type RingAnswer, ringAgain, subscribeGroupCall } from '@/lib/calls/groupCall';
import { t, tf } from '@/lib/i18n';
import { startRinging } from '@/lib/sounds';
import { cn } from '@/lib/utils';

const WORDS: Record<RingAnswer, string> = {
  calling: 'Calling…', ringing: 'Ringing…', joined: 'Joined', declined: 'Declined', busy: 'Busy',
};
const SHOWN = 4;

/** Over the stage of a group's call, for the one who called: who is ringing, and who never answered. */
export function GroupRinging({ room, alone }: { room: string; alone: boolean }) {
  const ring = useSyncExternalStore(subscribeGroupCall, groupRing);
  const [hidden, setHidden] = useState('');
  const mine = ring?.group.room === room ? ring : undefined;
  // Like any call, it sounds until the first person is there.
  const sounding = !!mine?.live && alone && Object.values(mine.people).some((answer) => answer === 'calling' || answer === 'ringing');
  useEffect(() => (sounding ? startRinging('outgoing') : undefined), [sounding]);

  if (!mine || hidden === mine.callId) return null;
  const left = Object.entries(mine.people).filter(([, answer]) => answer !== 'joined');
  if (left.length === 0) return null;
  const silent = left.filter(([, answer]) => answer === 'calling' || answer === 'ringing').length;
  if (silent === 0 && !alone) return null;
  // Everyone has said something: no more to wait for.
  const over = !mine.live || silent === 0;
  const title = !over ? silent === 1 ? t('Calling 1 person…') : tf('Calling {n} people…', { n: silent }) : t(silent === 0 && new Set(left.map(([, answer]) => answer)).size === 1 ? WORDS[left[0][1]] : 'No answer');
  return (
    <section aria-label={t('Group call')} className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b bg-accent/50 px-4 py-2">
      <ul className="flex min-w-0 items-center gap-2">
        {left.slice(0, SHOWN).map(([pubkey, answer]) => {
          const waiting = answer === 'calling' || answer === 'ringing';
          const Mark = waiting ? (over ? PhoneMissed : undefined) : X;
          return (
            <li key={pubkey} className="relative shrink-0">
              <UserAvatar pubkey={pubkey} className={cn('size-9', waiting && !over ? 'motion-safe:animate-pulse' : 'opacity-60')} />
              {Mark && <Mark aria-hidden="true" className="absolute -end-1 -bottom-1 size-4 rounded-full bg-background p-0.5 text-destructive" />}
              <span className="sr-only"><AuthorName pubkey={pubkey} />: {waiting && over ? t('No answer') : t(WORDS[answer])}</span>
            </li>
          );
        })}
        {left.length > SHOWN && <li className="text-sm text-muted-foreground tabular-nums">+{left.length - SHOWN}</li>}
      </ul>
      <p role="status" className="min-w-0 flex-1 truncate text-sm font-medium">{title}</p>
      {over && (
        <div className="flex shrink-0 items-center gap-1">
          {silent > 0 && <Button type="button" size="sm" variant="outline" className="rounded-full" onClick={ringAgain}>{t('Ring again')}</Button>}
          <Button type="button" size="icon" variant="ghost" className="rounded-full" aria-label={t('Close')} onClick={() => setHidden(mine.callId)}><X /></Button>
        </div>
      )}
    </section>
  );
}
