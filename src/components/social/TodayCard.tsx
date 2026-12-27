import { ChevronRight, Sun, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { UserAvatar } from '@/components/chat/UserAvatar';
import { useDigest } from '@/hooks/useDigest';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { locale, t, tf } from '@/lib/i18n';

const ENOUGH = 3;
const dayOf = (date: Date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

/** At the top of Home once a day: the best posts the reader missed. Opening or closing it is enough for the day. */
export function TodayCard({ pubkey }: { pubkey: string }) {
  const [today] = useState(() => dayOf(new Date()));
  const [done, setDone] = useLocalStorage(`nostr:today-card:${pubkey}`, '');
  return done === today ? null : <Card onDone={() => setDone(today)} />;
}

function Card({ onDone }: { onDone: () => void }) {
  const { events } = useDigest();
  if (events.length < ENOUGH) return null;
  const people = [...new Set(events.map((event) => event.pubkey))];
  return (
    <div className="border-b px-4 py-3 sm:px-6">
      <div className="relative flex items-center gap-3 rounded-2xl border bg-card p-3 pe-12">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300"><Sun className="size-6" /></span>
        <Link to="/social/today" onClick={onDone} className="min-w-0 flex-1 rounded-lg outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
          <p className="font-semibold">{t('Best posts you missed')}</p>
          <p className="text-sm text-muted-foreground">{tf('Posts today: {n}', { n: new Intl.NumberFormat(locale()).format(events.length) })}</p>
        </Link>
        <span aria-hidden="true" className="flex -space-x-2 max-sm:hidden rtl:space-x-reverse">{people.slice(0, 4).map((person) => <UserAvatar key={person} pubkey={person} className="size-8 ring-2 ring-card" />)}</span>
        <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground rtl:rotate-180" />
        <button type="button" onClick={onDone} aria-label={t('Hide')}
          className="absolute end-1 top-1 z-10 grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
