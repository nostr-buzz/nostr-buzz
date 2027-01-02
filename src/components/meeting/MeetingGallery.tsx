import { useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Focus, LayoutGrid, Maximize, Minimize, Monitor, Sparkles, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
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
  /**
   * On a phone the stage fills the screen and its view choices (what to pin, Focus, fullscreen)
   * are drawn in this element instead, inside the controls' More sheet. Only the pager stays.
   */
  compact?: boolean;
  viewSlot?: HTMLElement | null;
}

export function MeetingGallery({ people, speaker, focused, onFocusChange, display, children, compact = false, viewSlot }: GalleryProps) {
  const [page, setPage] = useState(0);
  const [source, setSource] = useState('auto');
  const pickerId = useId();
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
    document.getElementById(pickerId)?.focus({ preventScroll: true });
  }

  const view = <>
    <Combobox id={pickerId} aria-label={t('Stage source')} title={t('Choose what to pin on your stage')} value={source} size="sm"
      onValueChange={choose} className="max-w-56 flex-[1_1_10rem]" contentClassName="min-w-64"
      options={[
        { value: 'auto', label: t('Automatic view'), icon: <Sparkles /> },
        { value: 'gallery', label: t('Participant gallery'), icon: <LayoutGrid /> },
        ...screens.map(person => ({ value: 'screen:' + person.identity, label: tf('{name} · Screen', { name: person.name }), icon: <Monitor />, keywords: [t('Pin a shared screen')] })),
        ...people.map(person => ({ value: 'camera:' + person.identity, label: tf('{name} · Camera', { name: person.name }), icon: <Video />, keywords: [t('Pin a participant')] })),
      ]} />
    <Button type="button" variant={focused ? 'secondary' : 'ghost'} size="sm" aria-label={t('Focus stage')} aria-pressed={focused}
      title={focused ? t('Exit focus view') : t('Focus stage')} onClick={() => onFocusChange(!focused)}>
      <Focus aria-hidden="true" /> {t('Focus')}
    </Button>
    {display.available && <Button type="button" variant="ghost" size="icon" aria-label={display.fullscreen ? t('Exit fullscreen') : t('Enter fullscreen')}
      title={display.fullscreen ? t('Exit fullscreen') : t('Enter fullscreen')} onClick={() => void display.toggle()}>
      {display.fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
    </Button>}
  </>;
  const pager = showPeople && pages > 1 && (
    <nav aria-label={t('Participant pages')} className="flex items-center gap-1">
      <Button size="icon" variant="ghost" aria-label={t('Previous participants')} disabled={current === 0}
        onClick={() => setPage(current - 1)}><ChevronLeft /></Button>
      <span aria-live="polite" className="text-sm tabular-nums">{current + 1} / {pages}</span>
      <Button size="icon" variant="ghost" aria-label={t('Next participants')} disabled={current + 1 === pages}
        onClick={() => setPage(current + 1)}><ChevronRight /></Button>
    </nav>
  );

  return <>
    <div className={cn(
      'relative grid min-h-0 min-w-0 gap-px bg-stone-950',
      compact ? 'flex-1' : 'h-[clamp(10rem,62vw,54dvh)] lg:h-auto lg:flex-1',
      !compact && focused && 'h-[max(14rem,60dvh)]',
      display.fullscreen && 'h-auto flex-1',
      presenting && showPeople ? 'grid-rows-[minmax(0,1fr)_minmax(0,25%)]' : 'grid-rows-[minmax(0,1fr)]',
    )}>
      {screen && <ScreenTile key={screen.identity} person={screen} pinned={!!pinnedScreen} onPin={() => pin('screen:' + screen.identity)} />}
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
    {compact ? <>
      {pager && <div className="flex shrink-0 justify-center border-t py-1">{pager}</div>}
      {viewSlot && createPortal(
        <div role="group" aria-label={t('Stage view')} className="flex flex-wrap items-center gap-2">{view}</div>, viewSlot)}
    </> : (
      <div role="group" aria-label={t('Stage view')} className="flex shrink-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 border-t px-2 py-1">
        {view}
        {pager}
      </div>
    )}
    {display.error && <p role="status" className="px-2 text-center text-sm text-destructive">{display.error}</p>}
  </>;
}
