import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/useIsMobile';
import { cn } from '@/lib/utils';
import { ParticipantTile, ScreenTile } from './MeetingTracks';
import type { MeetingParticipant } from './useMeetingMedia';

export function MeetingGallery({ people }: { people: MeetingParticipant[] }) {
  const [page, setPage] = useState(0);
  const [selectedScreen, setSelectedScreen] = useState('');
  const mobile = useIsMobile();
  const screens = people.filter(person => person.sharing);
  const screen = screens.find(person => person.identity === selectedScreen) ?? screens[0];
  const perPage = screen && mobile ? 2 : 4;
  const pages = Math.ceil(people.length / perPage);
  const current = Math.min(page, pages - 1);
  const visible = people.slice(current * perPage, (current + 1) * perPage);

  return <>
    <div className={cn(
      'grid h-[clamp(10rem,62vw,54dvh)] min-h-0 gap-2 bg-stone-950 p-2 lg:h-auto lg:flex-1',
      screen ? 'grid-rows-[minmax(0,1fr)_minmax(0,25%)]' : 'grid-rows-[minmax(0,1fr)]',
    )}>
      {screen && <ScreenTile person={screen} />}
      <div
        className={cn('grid min-h-0 min-w-0 auto-rows-fr gap-2',
          screen ? 'mx-auto w-full grid-flow-col auto-cols-fr' : visible.length > 1 && 'grid-cols-2',
          !screen && visible.length === 3 && '[&>figure:first-child]:col-span-2',
        )}
        style={screen ? { maxWidth: `${visible.length * 12}rem` } : undefined}
      >
        {visible.map(person => <ParticipantTile key={person.identity} person={person} compact={!!screen} solo={!screen && people.length === 1} />)}
      </div>
    </div>
    {(pages > 1 || screens.length > 1) && (
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t px-2 py-1">
        {screens.length > 1 && (
          <select aria-label="Shared screen" value={screen.identity} onChange={e => setSelectedScreen(e.target.value)}
            className="h-9 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm">
            {screens.map(person => <option key={person.identity} value={person.identity}>{person.name} · Screen</option>)}
          </select>
        )}
        {pages > 1 && (
          <nav aria-label="Participant pages" className="flex items-center gap-2">
            <Button size="icon" variant="ghost" aria-label="Previous participants" disabled={current === 0}
              onClick={() => setPage(current - 1)}><ChevronLeft /></Button>
            <span aria-live="polite" className="text-sm tabular-nums">{current + 1} / {pages}</span>
            <Button size="icon" variant="ghost" aria-label="Next participants" disabled={current + 1 === pages}
              onClick={() => setPage(current + 1)}><ChevronRight /></Button>
          </nav>
        )}
      </div>
    )}
  </>;
}
