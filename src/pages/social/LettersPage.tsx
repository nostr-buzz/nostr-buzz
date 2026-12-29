import type { NostrEvent } from '@nostrify/nostrify';
import { useSeoMeta } from '@unhead/react';
import { Mail, MailOpen, PenLine, Reply } from 'lucide-react';
import { useEffect, useState } from 'react';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { HeaderAction } from '@/components/HeaderAction';
import { LoadingRows } from '@/components/loading/ContentSkeletons';
import { RelativeTime } from '@/components/RelativeTime';
import { FeedEmpty } from '@/components/social/FeedList';
import { LetterCard } from '@/components/social/LetterCard';
import { LetterDialog } from '@/components/social/LetterDialog';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLetters, useOpenLetter } from '@/hooks/useLetters';
import { t } from '@/lib/i18n';
import { letterTo, markOpened } from '@/lib/social/letters';
import { cn } from '@/lib/utils';

/** Letters: sealed notes on their own paper, for one person each. */
export function LettersPage() {
  const { user } = useCurrentUser();
  const { received, sent, unread, isLoading } = useLetters();
  const [box, setBox] = useState<'in' | 'out'>('in');
  const [open, setOpen] = useState<NostrEvent>();
  const [writing, setWriting] = useState<{ to?: string }>();
  useSeoMeta({ title: `${t('Letters')} · nostr.buzz` });
  const list = box === 'in' ? received : sent;
  const fresh = new Set(unread.map((event) => event.id));
  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Letters')}</h1>
          {user && <HeaderAction icon={PenLine} label={t('New letter')} onClick={() => setWriting({})} />}
        </div>
        {user && (
          <div role="group" aria-label={t('Letters')} className="flex gap-2 px-4 pb-3 sm:px-6">
            {(['in', 'out'] as const).map((id) => (
              <button key={id} type="button" aria-pressed={box === id} onClick={() => setBox(id)}
                className={cn('h-8 rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:h-11 pointer-coarse:px-4', box === id ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
                {id === 'in' ? t('Received') : t('Sent')}
              </button>
            ))}
          </div>
        )}
      </SocialHeader>
      {!user ? <FeedEmpty>{t('Join to send and receive letters.')}</FeedEmpty>
        : isLoading && !list.length ? <LoadingRows count={5} />
        : !list.length ? <FeedEmpty><p>{box === 'in' ? t('No letters yet.') : t('You sent no letters yet.')}</p><Button className="mt-4 rounded-full" onClick={() => setWriting({})}><PenLine /> {t('Write a letter')}</Button></FeedEmpty> : (
          <ul className="grid gap-4 p-4 sm:grid-cols-2 sm:p-6">
            {list.map((event) => {
              const other = box === 'in' ? event.pubkey : letterTo(event)!;
              const isNew = box === 'in' && fresh.has(event.id);
              return (
                <li key={event.id}>
                  <button type="button" onClick={() => setOpen(event)} className="group relative flex aspect-[8/5] w-full flex-col justify-end overflow-hidden rounded-xl border bg-[#FFF7E6] p-4 text-start text-[#2B2115] shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-transform motion-safe:hover:-translate-y-0.5">
                    <svg aria-hidden="true" viewBox="0 0 160 100" preserveAspectRatio="none" className="absolute inset-0 size-full"><path d={isNew || box === 'out' ? 'M0 0 L80 52 L160 0' : 'M0 0 L160 0 M0 0 L80 30 L160 0'} fill="none" stroke="#2B2115" strokeOpacity=".25" strokeWidth="1" vectorEffect="non-scaling-stroke" /></svg>
                    <span aria-hidden="true" className="absolute top-1/2 left-1/2 grid size-11 -translate-1/2 place-items-center rounded-full bg-[#B3261E] text-white shadow-md">{isNew || box === 'out' ? <Mail className="size-5" /> : <MailOpen className="size-5" />}</span>
                    <span className="relative flex min-w-0 items-center gap-2">
                      <UserAvatar pubkey={other} className="size-8" />
                      <span className="min-w-0 flex-1 truncate text-sm"><AuthorName pubkey={other} className="font-bold" /></span>
                      {isNew && <span className="rounded-full bg-[#B3261E] px-2 py-0.5 text-xs font-bold text-white">{t('New')}</span>}
                      <RelativeTime seconds={event.created_at} className="shrink-0 text-xs opacity-80" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      {open && <OpenLetter event={open} onClose={() => setOpen(undefined)} onReply={() => { setWriting({ to: open.pubkey }); setOpen(undefined); }} />}
      {writing && <LetterDialog to={writing.to} onClose={() => setWriting(undefined)} />}
    </>
  );
}

function OpenLetter({ event, onClose, onReply }: { event: NostrEvent; onClose: () => void; onReply: () => void }) {
  const { user } = useCurrentUser();
  const letter = useOpenLetter(event, true);
  const mine = event.pubkey === user?.pubkey;
  const other = mine ? letterTo(event)! : event.pubkey;
  const read = !!letter.data && !mine;
  useEffect(() => { if (read) markOpened(event.id); }, [read, event.id]);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{mine ? t('Your letter') : t('A letter for you')}</DialogTitle>
          <DialogDescription asChild><span className="flex min-w-0 items-center gap-2"><UserAvatar pubkey={other} className="size-6" /><AuthorName pubkey={other} className="truncate" /> · <RelativeTime seconds={event.created_at} className="shrink-0" /></span></DialogDescription>
        </DialogHeader>
        <DialogBody>
          {letter.data ? <LetterCard letter={letter.data} className="motion-safe:animate-in motion-safe:zoom-in-95" />
            : letter.isError ? <p role="alert" className="py-10 text-center text-muted-foreground">{letter.error instanceof Error ? letter.error.message : t('Could not open this letter.')}</p>
            : <Skeleton className="aspect-[5/4] w-full rounded-xl" />}
        </DialogBody>
        {!mine && <DialogFooter><Button onClick={onReply}><Reply /> {t('Write back')}</Button></DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}
