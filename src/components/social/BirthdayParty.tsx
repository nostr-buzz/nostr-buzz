import { Cake, Music, Square } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useEffect, useState } from 'react';

import { ComposeDialog } from '@/components/social/PostComposer';
import { Button } from '@/components/ui/button';
import { useCalls } from '@/hooks/useCalls';
import { t, tf } from '@/lib/i18n';
import { playSong, stopSong, useSongNote } from '@/lib/media/ocarina';
import { usePlayer } from '@/lib/media/player';
import { isBirthday, type Birthday } from '@/lib/profileExtras';

const PIECES = ['🎈', '🎉', '🎂', '🎈', '✨', '🎁', '🎈', '🎊', '✨', '🎈', '🎉', '✨', '🎈', '🎁'];

/** Happy Birthday to You: each note and how many beats it lasts. */
const TUNE = {
  bpm: 130,
  notes: ([
    [74, 0.75], [74, 0.25], [76, 1], [74, 1], [79, 1], [78, 2],
    [74, 0.75], [74, 0.25], [76, 1], [74, 1], [81, 1], [79, 2],
    [74, 0.75], [74, 0.25], [86, 1], [83, 1], [79, 1], [78, 1], [76, 1.5],
    [84, 0.75], [84, 0.25], [83, 1], [79, 1], [81, 1], [79, 2.5],
  ] as const).map(([midi, beats]) => ({ midi, beats })),
};
const HEARD = 'nostr-buzz:birthday-tune';

/** Whether the tune is still to play for this person today, and notes that it now did. */
function firstToday(pubkey: string, day: string): boolean {
  try {
    const [on, ...heard] = (localStorage.getItem(HEARD) ?? '').split(' ');
    const today = on === day ? heard : [];
    if (today.includes(pubkey)) return false;
    localStorage.setItem(HEARD, [day, ...today, pubkey].join(' '));
    return true;
  } catch {
    return false;
  }
}

/** On someone's profile, on their birthday: balloons once, and a way to wish them well. */
export function BirthdayParty({ pubkey, name, birthday, mine, canPost }: { pubkey: string; name: string; birthday?: Birthday; mine: boolean; canPost: boolean }) {
  const [today] = useState(() => new Date());
  const [writing, setWriting] = useState(false);
  const itIsToday = !!birthday && isBirthday(birthday, today);
  const id = `birthday:${pubkey}`;
  const sounding = useSongNote(id) >= 0;
  const { playing, waiting } = usePlayer();
  const inCall = useCalls().phase !== 'idle';
  const busy = playing || waiting || inCall;
  useEffect(() => {
    // Only where sound is welcome: after a tap in the app, with nothing else playing.
    if (!itIsToday || mine || busy || !navigator.userActivation?.hasBeenActive || document.hidden) return;
    if (firstToday(pubkey, today.toDateString().replaceAll(' ', '-'))) playSong(id, TUNE);
  }, [itIsToday, mine, busy, pubkey, today, id]);
  useEffect(() => itIsToday ? stopSong : undefined, [itIsToday]);
  if (!itIsToday) return null;
  const label = sounding ? t('Stop') : t('Play the birthday tune');
  return (
    <div className="mt-4 flex items-center gap-3 rounded-2xl border border-pink-500/30 bg-pink-500/10 px-4 py-3">
      <Cake aria-hidden="true" className="size-5 shrink-0 text-pink-600 dark:text-pink-400" />
      <p className="min-w-0 flex-1 text-sm font-medium" dir="auto">{mine ? t('Happy birthday!') : tf("It's {name}'s birthday today", { name })}</p>
      <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11" aria-label={label} title={label} onClick={() => sounding ? stopSong() : playSong(id, TUNE)}>{sounding ? <Square className="fill-current" /> : <Music />}</Button>
      {!mine && canPost && <Button type="button" size="sm" className="shrink-0 rounded-full pointer-coarse:h-11" onClick={() => setWriting(true)}>{t('Congratulate')}</Button>}
      <span aria-hidden="true" className="pointer-events-none fixed inset-0 z-40 overflow-hidden motion-reduce:hidden">
        {PIECES.map((piece, index) => (
          <span key={index} className="birthday-piece absolute text-3xl" style={{ insetInlineStart: `${4 + index * 6.7}%`, animationDelay: `${(index * 7 % 10) * 0.18}s` }}>{piece}</span>
        ))}
      </span>
      {writing && <ComposeDialog open onOpenChange={(open) => !open && setWriting(false)} initialText={`${t('Happy birthday!')} 🎂 nostr:${nip19.npubEncode(pubkey)} `} />}
    </div>
  );
}
