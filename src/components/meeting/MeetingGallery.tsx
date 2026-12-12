import { useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Focus, Maximize, Minimize } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/useIsMobile';
import { cn } from '@/lib/utils';
import { OffStageReactions } from './MeetingReactions';
import { ParticipantTile, ScreenTile } from './MeetingTracks';
import type { useMeetingFocusFullscreen } from './useMeetingFocusFullscreen';
import type { MeetingParticipant } from './useMeetingMedia';

import { t, tf } from '@/lib/i18n';
interface GalleryProps {
  people: MeetingParticipant[];
  speaker?: MeetingParticipant;
  focused: boolean;
  onFocusChange: (value: boolean) => void;
  display: ReturnType<typeof useMeetingFocusFullscreen>;
  /** Laid over the picture, such as live captions. */
  children?: ReactNode;
}

export function MeetingGallery({ people, speaker, focused, onFocusChange, display, children }: GalleryProps) {
  const [page, setPage] = useState(0);
  const [source, setSource] = useState('auto');
  const picker = useRef<HTMLSelectElement>(null);
  const mobile = useIsMobile();
  const screens = people.filter(person => person.sharing);
  const pinnedPerson = people.find(person => source === 'camera:' + person.identity);
  const pinnedScreen = screens.find(person => source === 'screen:' + person.identity);
  // Forget an ended share or departed participant, even if that identity returns.
  if (source !== 'auto' && source !== 'gallery' && !pinnedPerson && !pinnedScreen) setSource('auto');

  const screen = pinnedPerson || source === 'gallery' ? undefined : pinnedScreen ?? screens[0];
  const mainPerson = pinnedPerson ?? (focused && !screen ? speaker ?? people[0] : undefined);
  const presenting = Boolean(screen || mainPerson);
  const participants = mainPerson ? people.filter(person => person !== mainPerson) : people;
  const perPage = presenting && mobile ? 2 : 4;
  const pages = Math.max(1, Math.ceil(participants.length / perPage));
  const current = Math.min(page, pages - 1);
  const visible = participants.slice(current * perPage, (current + 1) * perPage);
  const showPeople = !focused && visible.length > 0;

  function choose(next: string) {
    setSource(next);
    setPage(0);
    if (next === 'gallery') onFocusChange(false);
  }
  function pin(value: string) {
    choose(value === source ? 'auto' : value);
    // A tile can move or disappear when pinned. Keep keyboard focus on a stable control.
    picker.current?.focus({ preventScroll: true });
  }

  return <>
    <div className={cn(
      'relative grid h-[clamp(10rem,62vw,54dvh)] min-h-0 min-w-0 gap-px bg-stone-950 lg:h-auto lg:flex-1',
      focused && 'h-[max(14rem,60dvh)]',
      display.fullscreen && 'h-auto flex-1',
      presenting && showPeople ? 'grid-rows-[minmax(0,1fr)_minmax(0,25%)]' : 'grid-rows-[minmax(0,1fr)]',
    )}>
      {screen && <ScreenTile person={screen} pinned={!!pinnedScreen} onPin={() => pin('screen:' + screen.identity)} />}
      {mainPerson && <ParticipantTile person={mainPerson} solo compact={false} pinned={!!pinnedPerson}
        onPin={() => pin('camera:' + mainPerson.identity)} />}
      {showPeople && <div
        className={cn('grid min-h-0 min-w-0 auto-rows-fr gap-px',
          presenting ? 'mx-auto w-full grid-flow-col auto-cols-fr' : visible.length > 1 && 'grid-cols-2',
          !presenting && visible.length === 3 && '[&>figure:first-child]:col-span-2',
        )}
        style={presenting ? { maxWidth: `${visible.length * 12}rem` } : undefined}
      >
        {visible.map(person => <ParticipantTile key={person.identity} person={person} compact={presenting}
          solo={!presenting && people.length === 1} pinned={false} onPin={() => pin('camera:' + person.identity)} />)}
      </div>}
      <OffStageReactions people={people} onStage={new Set([...(mainPerson ? [mainPerson.identity] : []), ...(showPeople ? visible.map(person => person.identity) : [])])} />
      {children}
    </div>
    <div role="group" aria-label={t('Stage view')} className="flex shrink-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 border-t px-2 py-1">
      <select ref={picker} aria-label={t('Stage source')} title={t('Choose what to pin on your stage')} value={source}
        onChange={event => choose(event.target.value)} className="h-9 min-w-0 max-w-44 flex-[1_1_9rem] truncate rounded-md border bg-background px-2 text-sm">
        <option value="auto">{t('Automatic view')}</option>
        <option value="gallery">{t('Participant gallery')}</option>
        {screens.length > 0 && <optgroup label={t('Pin a shared screen')}>
          {screens.map(person => <option key={person.identity} value={'screen:' + person.identity}>{tf('{name} · Screen', { name: person.name })}</option>)}
        </optgroup>}
        <optgroup label={t('Pin a participant')}>
          {people.map(person => <option key={person.identity} value={'camera:' + person.identity}>{tf('{name} · Camera', { name: person.name })}</option>)}
        </optgroup>
      </select>
      <Button type="button" variant={focused ? 'secondary' : 'ghost'} size="sm" aria-label={t('Focus stage')} aria-pressed={focused}
        title={focused ? t('Exit focus view') : t('Focus stage')} onClick={() => onFocusChange(!focused)}>
        <Focus aria-hidden="true" /> {t('Focus')}
      </Button>
      {display.available && <Button type="button" variant="ghost" size="icon" aria-label={display.fullscreen ? t('Exit fullscreen') : t('Enter fullscreen')}
        title={display.fullscreen ? t('Exit fullscreen') : t('Enter fullscreen')} onClick={() => void display.toggle()}>
        {display.fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
      </Button>}
      {showPeople && pages > 1 && (
        <nav aria-label={t('Participant pages')} className="flex items-center gap-1">
          <Button size="icon" variant="ghost" aria-label={t('Previous participants')} disabled={current === 0}
            onClick={() => setPage(current - 1)}><ChevronLeft /></Button>
          <span aria-live="polite" className="text-sm tabular-nums">{current + 1} / {pages}</span>
          <Button size="icon" variant="ghost" aria-label={t('Next participants')} disabled={current + 1 === pages}
            onClick={() => setPage(current + 1)}><ChevronRight /></Button>
        </nav>
      )}
    </div>
    {display.error && <p role="status" className="px-2 text-center text-sm text-destructive">{display.error}</p>}
  </>;
}
