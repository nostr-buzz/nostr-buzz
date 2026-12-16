import { ScrollArea } from '@/components/ui/scroll-area';
import { useContext, useEffect, useRef, type CSSProperties } from 'react';
import { Hand, SmilePlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { toast } from '@/hooks/useToast';
import { cn } from '@/lib/utils';
import { REACTIONS, ReactionsContext, useTileReactions, type MeetingReactions } from './useMeetingReactions';
import type { MeetingParticipant } from './useMeetingMedia';

import { t, tf } from '@/lib/i18n';

// Spread over the width so several at once do not sit on each other.
const lane = (id: number): CSSProperties => ({ insetInlineStart: `${12 + (id * 37) % 64}%` });

/** In the controls: emojis to send, and the raised hand. */
export function ReactButton({ session, handUp }: { session: MeetingReactions; handUp: boolean }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        {/* A short label for narrow phones: the amber color and the hand say the hand is up. */}
        <Button type="button" variant="ghost" aria-label={handUp ? t('React, hand up') : t('React')} title={t('Reactions and raise hand')}
          className={cn('h-14 min-w-0 flex-1 flex-col gap-1 rounded-xl px-1 text-xs sm:max-w-24',
            handUp ? 'bg-amber-400 text-amber-950 hover:bg-amber-300 hover:text-amber-950' : 'bg-muted text-muted-foreground')}>
          {handUp ? <Hand className="size-5" /> : <SmilePlus className="size-5" />}
          {t('React')}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" sideOffset={8} collisionPadding={12} aria-label={t('React')} className="w-auto max-w-[calc(100vw-1.5rem)] p-2">
        <PopoverTitle className="sr-only">{t('React')}</PopoverTitle>
        <div role="group" aria-label={t('Reactions')} className="grid grid-cols-4 gap-1">
          {REACTIONS.map(emoji => (
            <Button key={emoji} type="button" variant="ghost" aria-label={tf('Send {emoji}', { emoji })}
              className="size-12 rounded-xl p-0 text-2xl motion-safe:transition-transform motion-safe:active:scale-90" onClick={() => session.react(emoji)}>
              {emoji}
            </Button>
          ))}
        </div>
        <Button type="button" variant={handUp ? 'secondary' : 'default'} className="mt-2 h-11 w-full rounded-xl" aria-pressed={handUp}
          onClick={() => session.raise(!handUp)}>
          <Hand /> {handUp ? t('Lower hand') : t('Raise hand')}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** Next to the microphone on a person's tile while their hand is up, with their place in line. */
export function TileHand({ identity, compact }: { identity: string; compact: boolean }) {
  const { hand, hands } = useTileReactions(identity);
  if (!hand) return null;
  const label = hands > 1 ? tf('Hand raised, {n} in line', { n: hand }) : t('Hand raised');
  return (
    <span role="img" aria-label={label} title={label}
      className={cn('flex shrink-0 items-center gap-1 rounded-full bg-amber-400 p-2 text-xs font-bold text-amber-950 tabular-nums', compact && 'p-1')}>
      <Hand aria-hidden="true" className="size-4" />{hands > 1 && <span aria-hidden="true">{hand}</span>}
    </span>
  );
}

/** Reactions rising over a person's tile. */
export function TileReactions({ identity, compact }: { identity: string; compact: boolean }) {
  const { reactions } = useTileReactions(identity);
  if (!reactions.length) return null;
  return (
    <div aria-hidden="true" className={cn('pointer-events-none absolute inset-x-0 top-0 z-10 overflow-hidden [container-type:size]', compact ? 'bottom-6' : 'bottom-12')}>
      {reactions.map(reaction => (
        <span key={reaction.id} className={cn('reaction-rise absolute bottom-0 leading-none drop-shadow-md', compact ? 'text-2xl' : 'text-4xl sm:text-5xl')}
          style={lane(reaction.id)}>{reaction.emoji}</span>
      ))}
    </div>
  );
}

/** Reactions from people whose tile is not on the stage now, with their names, at the stage's edge. */
export function OffStageReactions({ onStage, people }: { onStage: Set<string>; people: MeetingParticipant[] }) {
  const { reactions } = useContext(ReactionsContext);
  const away = reactions.filter(reaction => !onStage.has(reaction.identity));
  if (!away.length) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute start-3 bottom-16 z-10 h-2/3 w-[min(18rem,calc(100%-1.5rem))] [container-type:size]">
      {/* Three lanes side by side, so names arriving together stay readable. */}
      {away.map(reaction => (
        <span key={reaction.id} className="reaction-rise absolute bottom-0 flex max-w-1/3 items-center gap-1 rounded-full bg-black/60 py-0.5 ps-1 pe-2 text-xs font-semibold text-white"
          style={{ insetInlineStart: `${(reaction.id % 3) * 100 / 3}%` }}>
          <span className="shrink-0 text-2xl leading-none">{reaction.emoji}</span>
          <bdi className="min-w-0 truncate">{people.find(person => person.identity === reaction.identity)?.name}</bdi>
        </span>
      ))}
    </div>
  );
}

/** On the stage while hands are up: how many, and the line in order; hosts can lower them. */
export function HandsBadge({ session, people }: { session: MeetingReactions; people: MeetingParticipant[] }) {
  const { hands } = useContext(ReactionsContext);
  if (!hands.length) return null;
  const host = session.isHost;
  const name = (identity: string) => {
    const person = people.find(item => item.identity === identity);
    if (!person) return t('Guest');
    return person.isLocal ? tf('{name} (you)', { name: person.name }) : person.name;
  };
  const label = hands.length === 1 ? t('1 raised hand') : tf('{n} raised hands', { n: hands.length });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={label} title={label}
          className="absolute end-2 top-2 z-10 inline-flex h-8 items-center gap-1.5 rounded-full bg-amber-400 px-3 text-xs font-bold text-amber-950 shadow-sm hover:bg-amber-300 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none tabular-nums">
          <Hand aria-hidden="true" className="size-4" /> {hands.length}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} collisionPadding={12} className="w-72 max-w-[calc(100vw-1.5rem)]">
        <PopoverTitle className="mb-2">{label}</PopoverTitle>
        <ScrollArea asChild>
          <ol className="max-h-64 space-y-1">
            {hands.map((hand, index) => {
              const mine = hand.identity === session.room.localParticipant.identity;
              return (
                <li key={hand.identity} className="flex min-h-11 items-center gap-2">
                  <span className="w-5 shrink-0 text-end text-sm text-muted-foreground tabular-nums">{index + 1}</span>
                  {/* The name keeps its own direction but lines up with the list. */}
                  <span className="min-w-0 flex-1 truncate"><bdi>{name(hand.identity)}</bdi></span>
                  {(host || mine) && (
                    <Button type="button" variant="outline" size="sm" className="h-9 shrink-0"
                      onClick={() => mine ? session.raise(false) : session.lower([hand.identity])}>{t('Lower')}</Button>
                  )}
                </li>
              );
            })}
          </ol>
        </ScrollArea>
        {host && hands.length > 1 && (
          <Button type="button" variant="secondary" className="mt-2 h-11 w-full" onClick={() => session.lower(hands.map(hand => hand.identity))}>
            {t('Lower all hands')}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Toasts: a hand going up, for hosts, and this person's own hand coming down by itself. */
export function ReactionNotices({ session, shown }: { session: MeetingReactions; shown: MeetingParticipant[] }) {
  // Only hands in this person's breakout room; read when a hand goes up, without watching again.
  const here = useRef(shown);
  useEffect(() => { here.current = shown; });
  useEffect(() => session.watch(event => {
    if (event.type === 'raised') {
      if (session.isHost && here.current.some(person => person.identity === event.identity)) {
        toast({ title: tf('{name} raised a hand', { name: event.name }) });
      }
    } else {
      toast({ title: event.by === 'host' ? t('A host lowered your hand') : t('Your hand was lowered as you spoke') });
    }
  }), [session]);
  return null;
}
