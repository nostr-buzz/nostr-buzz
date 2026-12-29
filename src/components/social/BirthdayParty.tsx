import { Cake } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useState } from 'react';

import { ComposeDialog } from '@/components/social/PostComposer';
import { Button } from '@/components/ui/button';
import { t, tf } from '@/lib/i18n';
import { isBirthday, type Birthday } from '@/lib/profileExtras';

const PIECES = ['🎈', '🎉', '🎂', '🎈', '✨', '🎁', '🎈', '🎊', '✨', '🎈', '🎉', '✨', '🎈', '🎁'];

/** On someone's profile, on their birthday: balloons once, and a way to wish them well. */
export function BirthdayParty({ pubkey, name, birthday, mine, canPost }: { pubkey: string; name: string; birthday?: Birthday; mine: boolean; canPost: boolean }) {
  const [today] = useState(() => new Date());
  const [writing, setWriting] = useState(false);
  if (!birthday || !isBirthday(birthday, today)) return null;
  return (
    <div className="mt-4 flex items-center gap-3 rounded-2xl border border-pink-500/30 bg-pink-500/10 px-4 py-3">
      <Cake aria-hidden="true" className="size-5 shrink-0 text-pink-600 dark:text-pink-400" />
      <p className="min-w-0 flex-1 text-sm font-medium" dir="auto">{mine ? t('Happy birthday!') : tf("It's {name}'s birthday today", { name })}</p>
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
