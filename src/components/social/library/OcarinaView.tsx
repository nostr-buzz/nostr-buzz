import { Play, Square } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type CSSProperties, useEffect } from 'react';
import { Link } from 'react-router-dom';

import { AuthorName } from '@/components/chat/UserAvatar';
import { formatClock } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { playSong, stopSong, useSongNote } from '@/lib/media/ocarina';
import { BUTTONS, noteName, OCARINA, type OcarinaSong, songSeconds, staffStep } from '@/lib/social/ocarina';
import { cn } from '@/lib/utils';

/** Turns of the arrow on the four yellow buttons, from the lowest to the highest. */
const TURNS = [180, 90, -90, 0];
const kindOf = (midi: number) => midi === BUTTONS[0] ? 'a' : (BUTTONS as readonly number[]).includes(midi) ? 'arrow' : 'between';
const CELL = { a: 'fill-violet-600 stroke-violet-600 text-white', arrow: 'fill-primary stroke-primary text-primary-foreground', between: 'fill-teal-700 stroke-teal-700 text-white' };
const TAIL = { a: 'bg-violet-600', arrow: 'bg-primary', between: 'bg-teal-700' };

/** A note as a honeycomb cell with its button on the ocarina. Notes between the buttons show their name. */
export function NoteCell({ midi, faint, className }: { midi: number; /** Still to come while the song plays. */ faint?: boolean; className?: string }) {
  const kind = kindOf(midi);
  const cell = <path d="M12 2.5 20.2 7.25v9.5L12 21.5l-8.2-4.75v-9.5Z" strokeWidth="3" strokeLinejoin="round" />;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={cn(CELL[kind], className)}>
      {/* Keeps the line of the staff from showing through. */}
      {faint && <g className="fill-background stroke-background">{cell}</g>}
      <g className={cn('motion-safe:transition-opacity', faint && 'opacity-45')}>
        {cell}
        {kind === 'arrow'
          ? <path d="M12 8.2 15.9 14.4H8.1Z" transform={`rotate(${TURNS[BUTTONS.indexOf(midi as typeof BUTTONS[number]) - 1]} 12 12)`} fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          : <text x="12" y="12.4" textAnchor="middle" dominantBaseline="central" fill="currentColor" stroke="none" fontSize={kind === 'a' ? 12 : 10} fontWeight="800">{kind === 'a' ? 'A' : noteName(midi).slice(0, -1).replace('#', '\u266f')}</text>}
      </g>
    </svg>
  );
}

/** The tune on a staff with one line for each button. A longer note has a longer tail, which fills while it sounds. */
export function SongNotes({ song: { notes, bpm }, sounding = -1, large, className }: { song: Pick<OcarinaSong, 'notes' | 'bpm'>; sounding?: number; large?: boolean; className?: string }) {
  const steps = notes.map((note) => staffStep(note.midi));
  const high = Math.max(BUTTONS.length - 1, ...steps);
  const low = Math.min(0, ...steps);
  const top = (step: number) => `calc(var(--step) * ${high - step})`;
  return (
    // Music is read from left to right in every language.
    <div dir="ltr" role="img" aria-label={notes.map((note) => noteName(note.midi)).join(' ')} className={cn('@container', className)}>
      <div className="relative flex" style={{ '--step': large ? '2rem' : '1.125rem', '--cell': `min(${large ? 2.75 : 1.875}rem, calc(100cqw / ${notes.length + 2}))`, height: `calc(var(--step) * ${high - low} + var(--cell))` } as CSSProperties}>
        {BUTTONS.map((midi, line) => <span key={midi} className="absolute inset-x-0 h-px bg-foreground/15" style={{ top: `calc(${top(line)} + var(--cell) / 2)` }} />)}
        {notes.map((note, index) => {
          const now = index === sounding;
          const tail = TAIL[kindOf(note.midi)];
          return (
            <span key={index} className="relative min-w-(--cell)"
              style={{ flex: `${1 + note.beats} 1 0`, maxWidth: `calc(var(--cell) * ${1.5 + note.beats * 1.5})` }}>
              <span className="absolute start-0 end-1 h-(--cell)" style={{ top: top(steps[index]) }}>
                <span className="absolute start-[calc(var(--cell)/2)] end-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-muted">
                  <span className={cn('absolute inset-0 opacity-35', tail)} />
                  <span className={cn('absolute inset-0 origin-left', tail, sounding >= index ? 'scale-x-100' : 'scale-x-0', now && 'motion-safe:transition-transform motion-safe:ease-linear')}
                    style={now ? { transitionDuration: `${note.beats * 60 / bpm}s` } : undefined} />
                </span>
                <NoteCell midi={note.midi} faint={sounding >= 0 && index > sounding} className={cn('absolute start-0 top-0 size-(--cell) motion-safe:transition-[scale,filter] motion-safe:duration-150', now && 'z-10 drop-shadow-[0_0_8px_var(--primary)] motion-safe:scale-125')} />
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** A song for the ocarina, played here from its notes. */
export function OcarinaView({ id, song, focus, className }: { id: string; song: OcarinaSong; focus?: boolean; className?: string }) {
  const sounding = useSongNote(id);
  const playing = sounding >= 0;
  const title = song.title ?? t('Ocarina song');
  const { source } = song;
  // Left behind, it falls silent.
  useEffect(() => () => { if (playing) stopSong(); }, [playing]);
  return (
    <div className={cn('rounded-2xl border bg-muted/40 p-3', focus && 'sm:p-5', className)}>
      <div className="flex items-center gap-3">
        <button type="button" onClick={(event) => { event.stopPropagation(); if (playing) stopSong(); else playSong(id, song); }} aria-label={tf(playing ? 'Pause {title}' : 'Play {title}', { title })}
          className={cn('grid shrink-0 place-items-center rounded-full bg-primary text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:scale-95 motion-safe:transition-transform', focus ? 'size-14' : 'size-11')}>
          {playing ? <Square aria-hidden="true" className="size-4 fill-current" /> : <Play aria-hidden="true" className="ms-0.5 size-5 fill-current" />}
        </button>
        <div className="min-w-0 flex-1">
          <p dir="auto" className={cn('leading-snug font-semibold wrap-anywhere', focus ? 'text-xl' : 'line-clamp-2 text-base')}>{title}</p>
          {source ? (
            <p className="flex min-w-0 gap-1.5 text-sm text-muted-foreground">
              <Link to={`/${nip19.neventEncode({ id: source.id, author: source.pubkey, kind: source.kind })}`} onClick={(event) => event.stopPropagation()} className="shrink-0 hover:text-foreground hover:underline">
                {source.kind === OCARINA ? t('The song it answers') : source.kind === 1 ? t('Made from a post') : t('Made from this')}
              </Link>
              {source.pubkey && <><span aria-hidden="true">·</span><span className="min-w-0 truncate"><AuthorName pubkey={source.pubkey} /></span></>}
            </p>
          ) : song.title && <p className="text-sm text-muted-foreground">{t('Ocarina song')}</p>}
        </div>
        <span className="shrink-0 self-start pt-1 text-xs text-muted-foreground tabular-nums">{formatClock(Math.max(1, songSeconds(song)))}</span>
      </div>
      <SongNotes song={song} sounding={sounding} large={focus} className="mt-3" />
    </div>
  );
}
