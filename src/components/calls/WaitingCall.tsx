import { Pause, PhoneForwarded, PhoneOff } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';

import { UserAvatar } from '@/components/chat/UserAvatar';
import { useAuthor } from '@/hooks/useAuthor';
import { displayName } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { startRinging } from '@/lib/sounds';
import { cn } from '@/lib/utils';

/** Someone else calls during a call: who it is, over the call or over the app when the call is small. */
export function WaitingCall({ peer, video, group, until, onDecline, onEndAndAnswer, onHoldAndAnswer }: {
  peer: string;
  video: boolean;
  /** Set for a group's call, with the group's name if it has one. */
  group?: string;
  until: number;
  onDecline: () => void;
  onEndAndAnswer: () => void;
  /** None while the call under way can't be put on hold. */
  onHoldAndAnswer?: () => void;
}) {
  const author = useAuthor(peer);
  const person = displayName(peer, author.data?.metadata);
  useEffect(() => startRinging('waiting', until), [until]);
  return (
    <section
      role="alertdialog"
      aria-label={tf('{name} is calling', { name: person })}
      // An open window keeps its focus and stays open when this is tapped.
      data-call-screen=""
      className="pointer-events-auto fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-[96] mx-auto max-w-md rounded-3xl bg-stone-800 p-4 text-white shadow-2xl ring-1 ring-white/15 animate-in fade-in slide-in-from-top-4 duration-200 motion-reduce:animate-none"
    >
      <div className="flex items-center gap-3">
        <UserAvatar pubkey={peer} className="size-12 shrink-0" />
        <div className="min-w-0 flex-1">
          <p dir="auto" className="truncate font-semibold">{group || person}</p>
          <p role="status" className="truncate text-sm text-white/75">
            {group ? tf('{name} is calling the group', { name: person })
              : group === '' ? t('Incoming group call') : video ? t('Incoming video call') : t('Incoming voice call')}
          </p>
        </div>
      </div>
      <div className="mt-4 flex items-start justify-around gap-2">
        <Choice label={t('Decline')} className="bg-red-600 hover:bg-red-500" onClick={onDecline}><PhoneOff /></Choice>
        <Choice label={t('End and answer')} className={onHoldAndAnswer ? 'bg-white/15 hover:bg-white/25' : 'bg-emerald-600 hover:bg-emerald-500'} onClick={onEndAndAnswer}><PhoneForwarded /></Choice>
        {onHoldAndAnswer && <Choice label={t('Hold and answer')} className="bg-emerald-600 hover:bg-emerald-500" onClick={onHoldAndAnswer}><Pause /></Choice>}
      </div>
    </section>
  );
}

function Choice({ label, className, onClick, children }: { label: string; className: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="group flex w-24 flex-col items-center gap-1.5 rounded-2xl text-center outline-none">
      <span aria-hidden="true" className={cn('grid size-13 place-items-center rounded-full transition-transform group-active:scale-95 group-focus-visible:ring-4 group-focus-visible:ring-white/50 motion-reduce:transition-none [&_svg]:size-6', className)}>{children}</span>
      <span className="text-xs text-white/85">{label}</span>
    </button>
  );
}

/** The other call, waiting for its turn. */
export function HeldCall({ peer, onSwitch, className }: { peer: string; onSwitch?: () => void; className?: string }) {
  const author = useAuthor(peer);
  return (
    <div className={cn('flex items-center gap-3 rounded-2xl bg-stone-800 py-2 ps-3 pe-2', className)}>
      <UserAvatar pubkey={peer} className="size-9 shrink-0" />
      <div className="min-w-0 flex-1">
        <p dir="auto" className="truncate text-sm font-semibold">{displayName(peer, author.data?.metadata)}</p>
        <p className="text-xs text-white/75">{t('On hold')}</p>
      </div>
      <button type="button" disabled={!onSwitch} onClick={onSwitch}
        className="h-11 shrink-0 rounded-full bg-white px-4 text-sm font-semibold text-stone-950 hover:bg-amber-50 disabled:opacity-50 focus-visible:ring-4 focus-visible:ring-white/50 focus-visible:outline-none">
        {t('Switch')}
      </button>
    </div>
  );
}
