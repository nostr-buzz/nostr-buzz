import { Ban, Flag, ListPlus, Mail, Megaphone, MoreHorizontal } from 'lucide-react';
import { type ReactNode, Suspense, useState } from 'react';

import { BlockDialog } from '@/components/chat/BlockControls';
import { AddToListDialog } from '@/components/social/Lists';
import { PublicMessageDialog } from '@/components/social/PublicMessageDialog';
import { ReportDialog } from '@/components/social/ReportDialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { shortNpub } from '@/lib/format';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
import { lazy } from '@/lib/lazy';

const LetterDialog = lazy(() => import('@/components/social/LetterDialog').then((module) => ({ default: module.LetterDialog })));

/** A quiet "…" menu with Add to list, Report and Block, for rows that show someone (reposts, zaps, people, cards). */
export function SocialBlockMenu({ pubkey, className, children }: {
  pubkey: string; className?: string;
  /** More items, above the usual ones. */
  children?: ReactNode;
}) {
  const { user } = useCurrentUser();
  const [confirm, setConfirm] = useState(false);
  const [listing, setListing] = useState(false);
  const [writing, setWriting] = useState(false);
  const [letter, setLetter] = useState(false);
  const [reporting, setReporting] = useState(false);
  if (!user || user.pubkey === pubkey) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={tf('Options for {name}', { name: shortNpub(pubkey) })}
            className={cn(
              // The finger-sized target on touch screens doesn't make the row taller.
              'relative z-10 -my-1 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:-my-2.5 pointer-coarse:size-11',
              className,
            )}
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {children}
          <DropdownMenuItem onSelect={() => setListing(true)}>
            <ListPlus /> {t('Add to list')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setWriting(true)}>
            <Megaphone /> {t('Public message')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setLetter(true)}>
            <Mail /> {t('Write a letter')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setReporting(true)}>
            <Flag /> {t('Report')}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirm(true)}>
            <Ban /> {t('Block')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <BlockDialog key={user.pubkey + pubkey} pubkey={pubkey} open={confirm} onOpenChange={setConfirm} />
      {listing && <AddToListDialog pubkey={pubkey} onClose={() => setListing(false)} />}
      {writing && <PublicMessageDialog pubkey={pubkey} onClose={() => setWriting(false)} />}
      {letter && <Suspense fallback={null}><LetterDialog to={pubkey} onClose={() => setLetter(false)} /></Suspense>}
      {reporting && <ReportDialog pubkey={pubkey} onClose={() => setReporting(false)} />}
    </>
  );
}
