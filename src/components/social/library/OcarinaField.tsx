import { Play, Square, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { NoteCell, SongNotes } from '@/components/social/library/OcarinaView';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Slider } from '@/components/ui/slider';
import { locale, t, tf } from '@/lib/i18n';
import { playNote, playSong, stopSong, useSongNote } from '@/lib/media/ocarina';
import { BUTTONS, draftLine, FASTEST, HIGHEST, LENGTHS, LOWEST, MAX_NOTES, noteName, readDraft, SLOWEST } from '@/lib/social/ocarina';
import { cn } from '@/lib/utils';

const DRAFT = 'draft';
const KEYS = Array.from({ length: HIGHEST - LOWEST + 1 }, (_, index) => LOWEST + index);
const isBlack = (midi: number) => noteName(midi).includes('#');
const WHITE = KEYS.filter((midi) => !isBlack(midi));
/** 1.5 as 1½, in the digits of the language. */
const lengthName = (length: number) => `${length >= 1 ? new Intl.NumberFormat(locale()).format(Math.floor(length)) : ''}${length % 1 ? '½' : ''}`;

/** Keys that write a tune as they are played, 3 to 16 notes. */
export function OcarinaField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const song = readDraft(value);
  const [beats, setBeats] = useState<number>(1);
  const sounding = useSongNote(DRAFT);
  const playing = sounding >= 0;
  const middle = useRef<HTMLButtonElement>(null);
  const full = song.notes.length >= MAX_NOTES;
  useEffect(() => {
    // The strip scrolls only once its scrollbar is there.
    const timer = setTimeout(() => middle.current?.scrollIntoView({ block: 'nearest', inline: 'center' }), 60);
    return () => { clearTimeout(timer); stopSong(); };
  }, []);
  const press = (midi: number) => {
    playNote(midi, Math.min(1, beats * 60 / song.bpm));
    if (!full) onChange(draftLine({ ...song, notes: [...song.notes, { midi, beats }] }));
  };
  const key = (midi: number, className: string) => (
    <button key={midi} ref={midi === 81 ? middle : undefined} type="button" aria-label={noteName(midi)} onClick={() => press(midi)}
      className={cn('flex flex-col items-center justify-end gap-1.5 rounded-b-lg border pb-2 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset active:bg-primary active:text-primary-foreground', className)}>
      {(BUTTONS as readonly number[]).includes(midi) && <NoteCell midi={midi} className="size-6" />}
      {!isBlack(midi) && noteName(midi)}
    </button>
  );
  return (
    <div id={id} role="group" aria-label={t('Song notes')} className="space-y-4">
      <div className="rounded-2xl border bg-muted/40 p-3">
        {song.notes.length ? <SongNotes song={song} sounding={sounding} /> : <p className="grid h-26 place-items-center text-center text-sm text-muted-foreground">{t('Tap the keys to write your song.')}</p>}
        <div className="mt-3 flex items-center gap-2">
          <Button type="button" size="sm" className="rounded-full pointer-coarse:h-11" disabled={!song.notes.length} onClick={() => playing ? stopSong() : playSong(DRAFT, song)}>
            {playing ? <Square className="fill-current" /> : <Play className="fill-current" />} {playing ? t('Stop') : t('Play')}
          </Button>
          <Button type="button" variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" disabled={!song.notes.length} onClick={() => { stopSong(); onChange(draftLine({ ...song, notes: song.notes.slice(0, -1) })); }}><Undo2 className="rtl:-scale-x-100" /> {t('Undo')}</Button>
          <span aria-live="polite" className="ms-auto text-sm text-muted-foreground tabular-nums">{tf('{n} of {total}', { n: song.notes.length, total: MAX_NOTES })}</span>
        </div>
      </div>
      <div role="radiogroup" aria-label={t('Note length')} className="flex gap-1.5">
        {LENGTHS.map((length) => (
          <button key={length} type="button" role="radio" aria-checked={length === beats} onClick={() => setBeats(length)}
            className={cn('h-9 min-w-0 flex-1 rounded-full border text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:h-11', length === beats ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent')}>
            <bdi dir="ltr">{lengthName(length)}</bdi>
          </button>
        ))}
      </div>
      <ScrollArea axis="x">
        <div dir="ltr" className="relative flex h-36 w-max min-w-full pb-3">
          {WHITE.map((midi) => (
            <span key={midi} className="relative flex min-w-11 flex-1">
              {key(midi, 'w-full bg-white text-zinc-600')}
              {/* A black key stands between its neighbours. */}
              {isBlack(midi + 1) && midi + 1 <= HIGHEST && <span className="absolute -end-3.5 top-0 z-10 flex h-20 w-7">{key(midi + 1, 'w-full bg-zinc-900 text-white')}</span>}
            </span>
          ))}
        </div>
      </ScrollArea>
      <div className="flex items-center gap-4 text-sm">
        <span className="shrink-0 text-muted-foreground">{t('Tempo')}</span>
        <Slider dir="ltr" min={SLOWEST} max={FASTEST} step={1} value={[song.bpm]} aria-label={t('Tempo')} onValueChange={([bpm]) => onChange(draftLine({ ...song, bpm }))} className="flex-1" />
        <span className="w-8 shrink-0 text-end tabular-nums">{new Intl.NumberFormat(locale()).format(song.bpm)}</span>
      </div>
    </div>
  );
}
